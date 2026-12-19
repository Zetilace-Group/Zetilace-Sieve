import fsp from "node:fs/promises";
import path from "node:path";

import type {
  AdapterId,
  CodeBoundary,
  DependencyGraph,
  DiagnosticRecord,
  PackageUsageRecord,
} from "@zetilace/sieve-graph";
import { sortDiagnostics } from "@zetilace/sieve-graph";

import { extractFileImports } from "./extractor.js";
import { buildUsageLedger, type UsageObservation } from "./ledger.js";
import { workspaceForFile } from "./paths.js";
import { createModuleResolver, type ResolverOverrides } from "./resolver.js";
import { collectSourceFiles } from "./scanner.js";

export interface AnalyzeUsageOptions {
  /** Force an adapter id for evidence records; defaults to the owning workspace adapter or `node`. */
  adapter?: AdapterId;
  maxFileSizeBytes?: number;
  extraIgnoredDirectories?: readonly string[];
  followGitignore?: boolean;
  /** Maximum shortest graph paths stored per package usage record (default 5). */
  maxPathsPerPackage?: number;
  /** Resolver overrides reserved for framework adapters (extensions, main fields, aliases). */
  resolverOverrides?: ResolverOverrides;
}

export interface UsageAnalysisResult {
  usage: PackageUsageRecord[];
  diagnostics: DiagnosticRecord[];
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

/**
 * Runs the Phase 3 analyzer pipeline for a repository: deterministic source
 * walk, AST extraction (with lazy Flow fallback), module resolution, and usage
 * ledger classification against the dependency graph.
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
  const scan = await collectSourceFiles(rootAbs, scanOptions);

  const resolverOptions: Parameters<typeof createModuleResolver>[0] = {
    rootDir: rootAbs,
    workspaces: graph.workspaces,
  };
  if (options.resolverOverrides !== undefined) {
    resolverOptions.overrides = options.resolverOverrides;
  }
  const resolver = createModuleResolver(resolverOptions);

  const diagnostics: DiagnosticRecord[] = [...scan.diagnostics];
  const observations: UsageObservation[] = [];
  const boundary: CodeBoundary = "unknown";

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
    const adapter = options.adapter ?? owner.adapters[0] ?? "node";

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
      const observation: UsageObservation = {
        workspace: owner.name,
        file: file.relativePath,
        line: reference.line,
        column: reference.column,
        specifier: reference.specifier,
        packageName: resolution.packageName,
        importKind: reference.importKind,
        boundary,
        proof: reference.proof,
        adapter,
      };
      if (resolution.resolvedPath !== undefined) {
        observation.resolvedPath = resolution.resolvedPath;
      }
      if (reference.note !== undefined) {
        observation.note = reference.note;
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

  return { usage, diagnostics: allDiagnostics };
}
