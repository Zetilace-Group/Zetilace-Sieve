import fsp from "node:fs/promises";
import path from "node:path";

import type {
  AdapterId,
  DependencyGraph,
  DiagnosticRecord,
  PackageUsageRecord,
} from "@zetilace/sieve-graph";
import { compareText, sortDiagnostics } from "@zetilace/sieve-graph";

import {
  type AdapterSelection,
  classifyWorkspaceBoundary,
  collectWorkspaceAdapterPlan,
  mergeResolverOverrideObjects,
  type WorkspaceAdapterPlan,
} from "./adapters/index.js";
import { extractFileImports } from "./extractor.js";
import { buildUsageLedger, type UsageObservation } from "./ledger.js";
import { workspaceForFile } from "./paths.js";
import { createModuleResolver, type ModuleResolver, type ResolverOverrides } from "./resolver.js";
import { collectSourceFiles } from "./scanner.js";

export interface AnalyzeUsageOptions {
  /**
   * Framework adapter selection. `"auto"` (the default) detects every
   * applicable adapter per workspace; an id forces that adapter.
   */
  adapter?: AdapterSelection;
  maxFileSizeBytes?: number;
  extraIgnoredDirectories?: readonly string[];
  followGitignore?: boolean;
  /** Maximum shortest graph paths stored per package usage record (default 5). */
  maxPathsPerPackage?: number;
  /** Extra resolver overrides merged after adapter-derived overrides. */
  resolverOverrides?: ResolverOverrides;
}

export interface WorkspaceAdapterSummary {
  workspace: string;
  path: string;
  adapters: AdapterId[];
  entryPoints: string[];
}

export interface UsageAnalysisResult {
  usage: PackageUsageRecord[];
  diagnostics: DiagnosticRecord[];
  /** Detected adapters and entry points per workspace (canonical order). */
  adapters: WorkspaceAdapterSummary[];
}

function diagnosticKey(diagnostic: DiagnosticRecord): string {
  return [
    diagnostic.code,
    diagnostic.severity,
    diagnostic.file ?? "",
    diagnostic.line ?? 0,
    diagnostic.column ?? 0,
    diagnostic.packageName ?? "",
    diagnostic.message,
  ].join("\u0000");
}

function dedupeDiagnostics(diagnostics: readonly DiagnosticRecord[]): DiagnosticRecord[] {
  const unique = new Map<string, DiagnosticRecord>();
  for (const diagnostic of diagnostics) {
    unique.set(diagnosticKey(diagnostic), diagnostic);
  }
  return sortDiagnostics([...unique.values()]);
}

function sortedWorkspaces(graph: DependencyGraph) {
  return [...graph.workspaces].sort((a, b) => {
    const byName = compareText(a.name, b.name);
    return byName !== 0 ? byName : compareText(a.path, b.path);
  });
}

function adapterSummaries(
  plans: ReadonlyMap<string, WorkspaceAdapterPlan>,
): WorkspaceAdapterSummary[] {
  return [...plans.values()]
    .map((plan) => ({
      workspace: plan.workspace,
      path: plan.workspacePath,
      adapters: [...plan.adapters],
      entryPoints: [...plan.entryPoints],
    }))
    .sort((a, b) => {
      const byWorkspace = compareText(a.workspace, b.workspace);
      return byWorkspace !== 0 ? byWorkspace : compareText(a.path, b.path);
    });
}

/**
 * Runs the analyzer pipeline for a repository: deterministic source walk, AST
 * extraction (with lazy Flow fallback), framework adapter detection, module
 * resolution, boundary tagging, and usage ledger classification against the
 * dependency graph.
 */
export async function analyzeUsage(
  rootDir: string,
  graph: DependencyGraph,
  options: AnalyzeUsageOptions = {},
): Promise<UsageAnalysisResult> {
  const rootAbs = path.resolve(rootDir);
  const scanOptions: Parameters<typeof collectSourceFiles>[1] = {};
  if (options.maxFileSizeBytes !== undefined) {
    scanOptions.maxFileSizeBytes = options.maxFileSizeBytes;
  }
  if (options.extraIgnoredDirectories !== undefined) {
    scanOptions.extraIgnoredDirectories = options.extraIgnoredDirectories;
  }
  if (options.followGitignore !== undefined) {
    scanOptions.followGitignore = options.followGitignore;
  }
  const workspacePaths = graph.workspaces.map((workspace) => workspace.path);
  scanOptions.workspacePaths = workspacePaths;
  const scan = await collectSourceFiles(rootAbs, scanOptions);

  const plans = new Map<string, WorkspaceAdapterPlan>();
  for (const workspace of sortedWorkspaces(graph)) {
    const plan = await collectWorkspaceAdapterPlan(rootAbs, workspace, {
      adapter: options.adapter ?? "auto",
      workspacePaths,
    });
    plans.set(workspace.name, plan);
  }

  const resolvers = new Map<string, ModuleResolver>();
  for (const plan of plans.values()) {
    const overrides = mergeResolverOverrideObjects(
      plan.resolverOverrides,
      options.resolverOverrides,
    );
    const resolverOptions: Parameters<typeof createModuleResolver>[0] = {
      rootDir: rootAbs,
      workspaces: graph.workspaces,
    };
    if (overrides !== undefined) {
      resolverOptions.overrides = overrides;
    }
    resolvers.set(plan.workspace, createModuleResolver(resolverOptions));
  }

  const diagnostics: DiagnosticRecord[] = [...scan.diagnostics];
  const observations: UsageObservation[] = [];

  for (const file of scan.files) {
    let sourceText: string;
    try {
      sourceText = await fsp.readFile(file.absolutePath, "utf8");
    } catch {
      diagnostics.push({
        code: "PARSE_FAILED",
        severity: "warning",
        message: `Unable to read ${file.relativePath} for analysis.`,
        file: file.relativePath,
      });
      continue;
    }

    const extraction = await extractFileImports(file.relativePath, sourceText, {
      filename: file.relativePath,
    });
    diagnostics.push(...extraction.diagnostics);

    const owner = workspaceForFile(graph.workspaces, file.relativePath);
    if (owner === undefined) {
      continue;
    }
    const plan = plans.get(owner.name);
    const resolver = resolvers.get(owner.name);
    if (plan === undefined || resolver === undefined) {
      continue;
    }

    const boundary = classifyWorkspaceBoundary(plan, file.relativePath, sourceText);
    const configFiles = new Set(plan.configFiles);

    for (const reference of extraction.references) {
      const resolution = resolver.resolve(file.relativePath, reference.specifier);
      if (resolution.kind === "builtin" || resolution.kind === "local") {
        continue;
      }
      if (resolution.kind === "unresolved") {
        diagnostics.push({
          code: "UNRESOLVED_SPECIFIER",
          severity: "warning",
          message: `Unable to resolve module specifier "${reference.specifier}".`,
          file: file.relativePath,
          line: reference.line,
          column: reference.column,
        });
        continue;
      }
      if (resolution.packageName === undefined) {
        continue;
      }

      let importKind = reference.importKind;
      let proof = reference.proof;
      let note = reference.note;
      if (
        configFiles.has(file.relativePath) &&
        importKind !== "type-only" &&
        importKind !== "jsx-runtime"
      ) {
        importKind = "config-plugin";
        proof = "ADAPTER";
        note = "Framework config file";
      }

      const observation: UsageObservation = {
        workspace: owner.name,
        file: file.relativePath,
        line: reference.line,
        column: reference.column,
        specifier: reference.specifier,
        packageName: resolution.packageName,
        importKind,
        boundary,
        proof,
        adapter: plan.primaryAdapter,
      };
      if (resolution.resolvedPath !== undefined) {
        observation.resolvedPath = resolution.resolvedPath;
      }
      if (note !== undefined) {
        observation.note = note;
      }
      observations.push(observation);
    }
  }

  for (const plan of plans.values()) {
    for (const usage of plan.nonImportUsages) {
      const observation: UsageObservation = {
        workspace: plan.workspace,
        file: usage.file,
        line: usage.line,
        column: usage.column,
        specifier: usage.specifier,
        packageName: usage.packageName,
        importKind: usage.importKind,
        boundary: usage.boundary,
        proof: usage.proof,
        adapter: usage.adapter,
      };
      if (usage.note !== undefined) {
        observation.note = usage.note;
      }
      observations.push(observation);
    }
  }

  const allDiagnostics = dedupeDiagnostics(diagnostics);
  const ledgerInput: Parameters<typeof buildUsageLedger>[0] = {
    graph,
    observations,
    diagnostics: allDiagnostics,
  };
  if (options.maxPathsPerPackage !== undefined) {
    ledgerInput.maxPathsPerPackage = options.maxPathsPerPackage;
  }
  const usage = buildUsageLedger(ledgerInput);

  return { usage, diagnostics: allDiagnostics, adapters: adapterSummaries(plans) };
}
