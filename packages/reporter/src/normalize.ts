import type {
  ChangeImpactRecord,
  DependencySection,
  DiagnosticRecord,
  EvidenceRecord,
  PackageUsageRecord,
  ReachabilityProof,
  SieveReport,
  SieveSummary,
  UsageStatus,
} from "@zetilace/sieve-graph";
import {
  compareStringArrays,
  compareText,
  compareVersions,
  SCHEMA_VERSION,
  sortDependencyGraph,
  sortDiagnostics,
} from "@zetilace/sieve-graph";

const SECTION_ORDER: Record<DependencySection, number> = {
  dependencies: 0,
  devDependencies: 1,
  peerDependencies: 2,
  optionalDependencies: 3,
  transitive: 4,
};

const STATUS_ORDER: Record<UsageStatus, number> = {
  USED: 0,
  CONFIG_OR_PLUGIN: 1,
  INTERNAL_WORKSPACE: 2,
  UNUSED: 3,
  PHANTOM: 4,
  INDETERMINATE: 5,
};

function compareOptionalText(a: string | undefined, b: string | undefined): number {
  return compareText(a ?? "", b ?? "");
}

function normalizeDeclaredSections(sections: readonly DependencySection[]): DependencySection[] {
  return [...new Set(sections)].sort((a, b) => {
    const byOrder = SECTION_ORDER[a] - SECTION_ORDER[b];
    return byOrder !== 0 ? byOrder : compareText(a, b);
  });
}

function normalizeVersions(versions: readonly string[]): string[] {
  return [...new Set(versions)].sort((a, b) => {
    const byVersion = compareVersions(a, b);
    return byVersion !== 0 ? byVersion : compareText(a, b);
  });
}

function normalizeEvidence(evidence: EvidenceRecord): EvidenceRecord {
  const normalized: EvidenceRecord = {
    file: evidence.file,
    line: evidence.line,
    column: evidence.column,
    specifier: evidence.specifier,
    ...(evidence.resolvedPath !== undefined ? { resolvedPath: evidence.resolvedPath } : {}),
    importKind: evidence.importKind,
    boundary: evidence.boundary,
    proof: evidence.proof,
    adapter: evidence.adapter,
    ...(evidence.note !== undefined ? { note: evidence.note } : {}),
  };
  return normalized;
}

function compareEvidence(a: EvidenceRecord, b: EvidenceRecord): number {
  return (
    compareText(a.file, b.file) ||
    a.line - b.line ||
    a.column - b.column ||
    compareText(a.specifier, b.specifier) ||
    compareText(a.importKind, b.importKind) ||
    compareText(a.boundary, b.boundary) ||
    compareText(a.proof, b.proof) ||
    compareText(a.adapter, b.adapter) ||
    compareOptionalText(a.resolvedPath, b.resolvedPath) ||
    compareOptionalText(a.note, b.note)
  );
}

function normalizeUsageRecord(record: PackageUsageRecord): PackageUsageRecord {
  const evidence = record.evidence.map(normalizeEvidence).sort(compareEvidence);
  const shortestPaths = record.shortestPaths
    .map((dependencyPath) => [...dependencyPath])
    .sort(compareStringArrays);

  return {
    workspace: record.workspace,
    packageName: record.packageName,
    declaredSections: normalizeDeclaredSections(record.declaredSections),
    resolvedVersions: normalizeVersions(record.resolvedVersions),
    status: record.status,
    runtimeUsed: record.runtimeUsed,
    typeOnlyUsed: record.typeOnlyUsed,
    evidence,
    shortestPaths,
  };
}

function compareUsage(a: PackageUsageRecord, b: PackageUsageRecord): number {
  return (
    compareText(a.workspace, b.workspace) ||
    compareText(a.packageName, b.packageName) ||
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
    compareStringArrays(a.resolvedVersions, b.resolvedVersions)
  );
}

function normalizeDiagnostic(diagnostic: DiagnosticRecord): DiagnosticRecord {
  return {
    code: diagnostic.code,
    severity: diagnostic.severity,
    message: diagnostic.message,
    ...(diagnostic.file !== undefined ? { file: diagnostic.file } : {}),
    ...(diagnostic.line !== undefined ? { line: diagnostic.line } : {}),
    ...(diagnostic.column !== undefined ? { column: diagnostic.column } : {}),
    ...(diagnostic.packageName !== undefined ? { packageName: diagnostic.packageName } : {}),
  };
}

function normalizeReachability(proof: ReachabilityProof): ReachabilityProof {
  return {
    advisoryId: proof.advisoryId,
    packageName: proof.packageName,
    affectedVersion: proof.affectedVersion,
    vulnerableSymbols: [...proof.vulnerableSymbols],
    status: proof.status,
    ...(proof.entryPoint !== undefined ? { entryPoint: proof.entryPoint } : {}),
    ...(proof.boundary !== undefined ? { boundary: proof.boundary } : {}),
    callChain: proof.callChain.map((entry) => ({
      file: entry.file,
      line: entry.line,
      symbol: entry.symbol,
    })),
    reason: proof.reason,
  };
}

function compareReachability(a: ReachabilityProof, b: ReachabilityProof): number {
  return (
    compareText(a.advisoryId, b.advisoryId) ||
    compareText(a.packageName, b.packageName) ||
    compareVersions(a.affectedVersion, b.affectedVersion) ||
    compareText(a.status, b.status) ||
    compareOptionalText(a.entryPoint, b.entryPoint) ||
    compareOptionalText(a.boundary, b.boundary) ||
    compareText(a.reason, b.reason)
  );
}

function compareUsagesByLocation(
  a: { file: string; line: number; column: number },
  b: { file: string; line: number; column: number },
): number {
  return compareText(a.file, b.file) || a.line - b.line || a.column - b.column;
}

function normalizeImpact(record: ChangeImpactRecord): ChangeImpactRecord {
  return {
    packageName: record.packageName,
    fromVersion: record.fromVersion,
    toVersion: record.toVersion,
    symbol: record.symbol,
    changeKind: record.changeKind,
    affectedUsages: record.affectedUsages
      .map((usage) => ({
        file: usage.file,
        line: usage.line,
        column: usage.column,
      }))
      .sort(compareUsagesByLocation),
  };
}

function compareImpact(a: ChangeImpactRecord, b: ChangeImpactRecord): number {
  return (
    compareText(a.packageName, b.packageName) ||
    compareVersions(a.fromVersion, b.fromVersion) ||
    compareVersions(a.toVersion, b.toVersion) ||
    compareText(a.symbol, b.symbol) ||
    compareText(a.changeKind, b.changeKind)
  );
}

function normalizeSummary(summary: SieveSummary): SieveSummary {
  return {
    workspaceCount: summary.workspaceCount,
    totalNodes: summary.totalNodes,
    directDeclaredCount: summary.directDeclaredCount,
    transitiveCount: summary.transitiveCount,
    duplicatePackageCount: summary.duplicatePackageCount,
    cycleCount: summary.cycleCount,
    usedCount: summary.usedCount,
    configOrPluginCount: summary.configOrPluginCount,
    unusedCount: summary.unusedCount,
    phantomCount: summary.phantomCount,
    indeterminateCount: summary.indeterminateCount,
    ...(summary.reachableCount !== undefined ? { reachableCount: summary.reachableCount } : {}),
    ...(summary.unreachableCount !== undefined
      ? { unreachableCount: summary.unreachableCount }
      : {}),
    ...(summary.impactedCallSiteCount !== undefined
      ? { impactedCallSiteCount: summary.impactedCallSiteCount }
      : {}),
  };
}

/**
 * Returns a deep, canonically sorted copy of a report. Sorting follows
 * `docs/SCHEMA.md` determinism rules and uses locale-independent comparisons so
 * every renderer produces byte-identical output for equivalent inputs.
 */
export function normalizeReport(report: SieveReport): SieveReport {
  if (report.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(
      `Unsupported report schemaVersion "${String(report.schemaVersion)}"; expected "${SCHEMA_VERSION}".`,
    );
  }

  const normalized: SieveReport = {
    schemaVersion: report.schemaVersion,
    tool: {
      name: report.tool.name,
      version: report.tool.version,
    },
    ...(report.generatedAt !== undefined ? { generatedAt: report.generatedAt } : {}),
    repository: {
      rootName: report.repository.rootName,
      lockfile: report.repository.lockfile,
      adapters: [...report.repository.adapters].sort(compareText),
      offline: report.repository.offline,
    },
    summary: normalizeSummary(report.summary),
    graph: sortDependencyGraph(report.graph),
    usage: report.usage.map(normalizeUsageRecord).sort(compareUsage),
    diagnostics: sortDiagnostics(report.diagnostics).map(normalizeDiagnostic),
    ...(report.reachability !== undefined
      ? { reachability: report.reachability.map(normalizeReachability).sort(compareReachability) }
      : {}),
    ...(report.impact !== undefined
      ? { impact: report.impact.map(normalizeImpact).sort(compareImpact) }
      : {}),
  };
  return normalized;
}
