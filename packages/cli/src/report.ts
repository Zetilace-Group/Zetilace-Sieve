import path from "node:path";

import {
  type AdapterId,
  type AdapterSelection,
  type AnalyzeUsageOptions,
  analyzeUsage,
  type UsageAnalysisResult,
} from "@zetilace/sieve-analyzer";
import {
  buildDependencyGraph,
  compareText,
  type DependencyGraph,
  type DiagnosticRecord,
  type ReachabilityProof,
  SCHEMA_VERSION,
  type SieveReport,
  type SieveSummary,
  sortDiagnostics,
} from "@zetilace/sieve-graph";
import { resolveIntelCacheDbPath } from "@zetilace/sieve-intel";
import { analyzeReachability } from "@zetilace/sieve-reachability";

import { assertReportEnvelope } from "./schemas.js";
import { CLI_VERSION } from "./version.js";

export interface BuildSieveReportOptions {
  adapter?: AdapterSelection;
  offline?: boolean;
  /**
   * Local intel cache directory. When present, the report is enriched with
   * vulnerability reachability proofs from that offline cache.
   */
  cacheDir?: string;
  /** Included only for explicit non-deterministic captures. */
  generatedAt?: string;
}

export interface BuiltSieveReport {
  rootDir: string;
  rootName: string;
  graph: DependencyGraph;
  analysis: UsageAnalysisResult;
  report: SieveReport;
}

export function toolInfo(): SieveReport["tool"] {
  return { name: "Zetilace Sieve", version: CLI_VERSION };
}

function uniqueSortedAdapters(
  summaries: readonly { adapters: readonly AdapterId[] }[],
): AdapterId[] {
  const adapters = new Set<AdapterId>();
  for (const summary of summaries) {
    for (const adapter of summary.adapters) {
      adapters.add(adapter);
    }
  }
  return [...adapters].sort(compareText);
}

function dedupeDiagnostics(diagnostics: readonly DiagnosticRecord[]): DiagnosticRecord[] {
  const byKey = new Map<string, DiagnosticRecord>();
  for (const diagnostic of diagnostics) {
    const key = [
      diagnostic.code,
      diagnostic.severity,
      diagnostic.file ?? "",
      diagnostic.line ?? 0,
      diagnostic.column ?? 0,
      diagnostic.packageName ?? "",
      diagnostic.message,
    ].join("\u0000");
    byKey.set(key, diagnostic);
  }
  return sortDiagnostics([...byKey.values()]);
}

function summarize(graph: DependencyGraph, usage: SieveReport["usage"]): SieveSummary {
  let directDeclaredCount = 0;
  let usedCount = 0;
  let configOrPluginCount = 0;
  let unusedCount = 0;
  let phantomCount = 0;
  let indeterminateCount = 0;

  for (const record of usage) {
    if (record.declaredSections.length > 0) {
      directDeclaredCount += 1;
    }
    switch (record.status) {
      case "USED":
        usedCount += 1;
        break;
      case "CONFIG_OR_PLUGIN":
        configOrPluginCount += 1;
        break;
      case "UNUSED":
        unusedCount += 1;
        break;
      case "PHANTOM":
        phantomCount += 1;
        break;
      case "INDETERMINATE":
        indeterminateCount += 1;
        break;
      default:
        break;
    }
  }

  return {
    workspaceCount: graph.workspaces.length,
    totalNodes: graph.nodes.length,
    directDeclaredCount,
    transitiveCount: graph.nodes.filter((node) => !node.isInternal && node.minDepth >= 2).length,
    duplicatePackageCount: graph.duplicates.length,
    cycleCount: graph.cycles.length,
    usedCount,
    configOrPluginCount,
    unusedCount,
    phantomCount,
    indeterminateCount,
  };
}

function reachabilityCounts(proofs: readonly ReachabilityProof[]): {
  reachableCount: number;
  unreachableCount: number;
} {
  let reachableCount = 0;
  let unreachableCount = 0;
  for (const proof of proofs) {
    if (proof.status === "REACHABLE") {
      reachableCount += 1;
    } else if (proof.status === "UNREACHABLE") {
      unreachableCount += 1;
    }
  }
  return { reachableCount, unreachableCount };
}

/** Builds the canonical v0.1 report from the graph engine and analyzer. */
export async function buildSieveReport(
  rootDir: string,
  options: BuildSieveReportOptions = {},
): Promise<BuiltSieveReport> {
  const resolvedRoot = path.resolve(rootDir);
  const graphResult = buildDependencyGraph(resolvedRoot);
  const graph = graphResult.graph;

  const analyzeOptions: AnalyzeUsageOptions = {};
  if (options.adapter !== undefined) {
    analyzeOptions.adapter = options.adapter;
  }
  const analysis = await analyzeUsage(resolvedRoot, graph, analyzeOptions);

  const adaptersByWorkspace = new Map<string, AdapterId[]>();
  for (const summary of analysis.adapters) {
    adaptersByWorkspace.set(summary.workspace, summary.adapters);
  }
  const enrichedGraph: DependencyGraph = {
    ...graph,
    workspaces: graph.workspaces.map((workspace) => ({
      ...workspace,
      adapters: [...(adaptersByWorkspace.get(workspace.name) ?? [])],
    })),
  };

  const summary = summarize(enrichedGraph, analysis.usage);
  let reachability: ReachabilityProof[] | undefined;
  if (options.cacheDir !== undefined) {
    const cacheDbPath = resolveIntelCacheDbPath(options.cacheDir);
    const reachabilityOptions: Parameters<typeof analyzeReachability>[2] = { cacheDbPath };
    if (options.adapter !== undefined) {
      reachabilityOptions.adapter = options.adapter;
    }
    const analysisResult = await analyzeReachability(
      resolvedRoot,
      enrichedGraph,
      reachabilityOptions,
    );
    reachability = analysisResult.proofs;
    const counts = reachabilityCounts(reachability);
    summary.reachableCount = counts.reachableCount;
    summary.unreachableCount = counts.unreachableCount;
  }
  const report: SieveReport = {
    schemaVersion: SCHEMA_VERSION,
    tool: toolInfo(),
    ...(options.generatedAt !== undefined ? { generatedAt: options.generatedAt } : {}),
    repository: {
      rootName: graphResult.rootName,
      lockfile: graph.lockfile,
      adapters: uniqueSortedAdapters(analysis.adapters),
      offline: options.offline ?? false,
    },
    summary,
    graph: enrichedGraph,
    usage: analysis.usage,
    diagnostics: dedupeDiagnostics([...graphResult.diagnostics, ...analysis.diagnostics]),
    ...(reachability !== undefined ? { reachability } : {}),
  };

  assertReportEnvelope(report);
  return {
    rootDir: resolvedRoot,
    rootName: graphResult.rootName,
    graph,
    analysis,
    report,
  };
}

export function repositoryInfo(
  rootName: string,
  graph: DependencyGraph,
  adapters: readonly AdapterId[],
  offline = false,
): SieveReport["repository"] {
  return {
    rootName,
    lockfile: graph.lockfile,
    adapters: uniqueSortedAdapters([{ adapters }]),
    offline,
  };
}
