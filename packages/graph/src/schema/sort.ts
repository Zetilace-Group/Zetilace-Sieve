import type {
  DependencyEdge,
  DependencyGraph,
  DependencyNode,
  DiagnosticRecord,
  WorkspaceInfo,
} from "./core.js";

/**
 * Canonical sorting and comparison helpers.
 *
 * Every comparison is locale-independent (UTF-16 code unit order) so output is
 * byte-identical across machines and runtimes.
 */

export function compareText(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

export function compareStringArrays(a: readonly string[], b: readonly string[]): number {
  const shared = Math.min(a.length, b.length);
  for (let index = 0; index < shared; index += 1) {
    const cmp = compareText(a[index] ?? "", b[index] ?? "");
    if (cmp !== 0) {
      return cmp;
    }
  }
  return a.length - b.length;
}

function splitNumericSegment(segment: string): { numeric: number | undefined; suffix: string } {
  const match = /^(\d+)(.*)$/.exec(segment);
  if (!match) {
    return { numeric: undefined, suffix: segment };
  }
  return { numeric: Number(match[1]), suffix: match[2] ?? "" };
}

/**
 * Deterministic natural version comparison (`2.0.0` < `2.1.3` < `10.0.0`).
 * Not a semver range evaluator; used only for stable ordering of versions.
 */
export function compareVersions(a: string, b: string): number {
  const aSegments = a.split(".");
  const bSegments = b.split(".");
  const length = Math.max(aSegments.length, bSegments.length);
  for (let index = 0; index < length; index += 1) {
    const aSegment = aSegments[index] ?? "0";
    const bSegment = bSegments[index] ?? "0";
    if (aSegment === bSegment) {
      continue;
    }
    const aPart = splitNumericSegment(aSegment);
    const bPart = splitNumericSegment(bSegment);
    if (
      aPart.numeric !== undefined &&
      bPart.numeric !== undefined &&
      aPart.numeric !== bPart.numeric
    ) {
      return aPart.numeric < bPart.numeric ? -1 : 1;
    }
    const full = compareText(aSegment, bSegment);
    if (full !== 0) {
      return full;
    }
  }
  return 0;
}

/**
 * Rotates a cycle so its lexicographically smallest node id is first.
 * Cycle arrays list each node once; the final node implicitly closes back to
 * the first node.
 */
export function canonicalizeCycle(cycle: readonly string[]): string[] {
  if (cycle.length === 0) {
    return [];
  }
  let minIndex = 0;
  for (let index = 1; index < cycle.length; index += 1) {
    if (compareText(cycle[index] ?? "", cycle[minIndex] ?? "") < 0) {
      minIndex = index;
    }
  }
  return [...cycle.slice(minIndex), ...cycle.slice(0, minIndex)];
}

function sortRecord(record: Readonly<Record<string, string>>): Record<string, string> {
  const sorted: Record<string, string> = {};
  for (const key of Object.keys(record).sort(compareText)) {
    const value = record[key];
    if (value !== undefined) {
      sorted[key] = value;
    }
  }
  return sorted;
}

export function sortWorkspaces(workspaces: readonly WorkspaceInfo[]): WorkspaceInfo[] {
  return workspaces
    .map((workspace) => ({
      name: workspace.name,
      path: workspace.path,
      adapters: [...workspace.adapters].sort(compareText),
      declaredDependencies: sortRecord(workspace.declaredDependencies),
      declaredDevDependencies: sortRecord(workspace.declaredDevDependencies),
      declaredPeerDependencies: sortRecord(workspace.declaredPeerDependencies),
      declaredOptionalDependencies: sortRecord(workspace.declaredOptionalDependencies),
    }))
    .sort((a, b) => {
      const byName = compareText(a.name, b.name);
      return byName !== 0 ? byName : compareText(a.path, b.path);
    });
}

export function sortNodes(nodes: readonly DependencyNode[]): DependencyNode[] {
  return nodes
    .map((node) => ({
      ...node,
      directInWorkspaces: [...node.directInWorkspaces].sort(compareText),
    }))
    .sort((a, b) => compareText(a.id, b.id));
}

export function sortEdges(edges: readonly DependencyEdge[]): DependencyEdge[] {
  return [...edges].sort((a, b) => {
    const byFrom = compareText(a.from, b.from);
    if (byFrom !== 0) {
      return byFrom;
    }
    const byTo = compareText(a.to, b.to);
    if (byTo !== 0) {
      return byTo;
    }
    const byKind = compareText(a.kind, b.kind);
    if (byKind !== 0) {
      return byKind;
    }
    return compareText(a.range ?? "", b.range ?? "");
  });
}

export function sortCycles(cycles: readonly (readonly string[])[]): string[][] {
  const unique = new Map<string, string[]>();
  for (const cycle of cycles) {
    const canonical = canonicalizeCycle(cycle);
    unique.set(canonical.join("\u0000"), canonical);
  }
  return [...unique.values()].sort(compareStringArrays);
}

export function sortDuplicates(
  duplicates: readonly { name: string; versions: readonly string[] }[],
): Array<{ name: string; versions: string[] }> {
  return duplicates
    .map((entry) => ({
      name: entry.name,
      versions: [...new Set(entry.versions)].sort((a, b) => {
        const cmp = compareVersions(a, b);
        return cmp !== 0 ? cmp : compareText(a, b);
      }),
    }))
    .sort((a, b) => compareText(a.name, b.name));
}

export function sortDiagnostics(diagnostics: readonly DiagnosticRecord[]): DiagnosticRecord[] {
  return [...diagnostics].sort((a, b) => {
    const byCode = compareText(a.code, b.code);
    if (byCode !== 0) {
      return byCode;
    }
    const byFile = compareText(a.file ?? "", b.file ?? "");
    if (byFile !== 0) {
      return byFile;
    }
    const byLine = (a.line ?? 0) - (b.line ?? 0);
    if (byLine !== 0) {
      return byLine;
    }
    const byPackage = compareText(a.packageName ?? "", b.packageName ?? "");
    if (byPackage !== 0) {
      return byPackage;
    }
    const byColumn = (a.column ?? 0) - (b.column ?? 0);
    if (byColumn !== 0) {
      return byColumn;
    }
    const bySeverity = compareText(a.severity, b.severity);
    return bySeverity !== 0 ? bySeverity : compareText(a.message, b.message);
  });
}

export function sortDependencyGraph(graph: DependencyGraph): DependencyGraph {
  return {
    lockfile: graph.lockfile,
    workspaces: sortWorkspaces(graph.workspaces),
    nodes: sortNodes(graph.nodes),
    edges: sortEdges(graph.edges),
    cycles: sortCycles(graph.cycles),
    duplicates: sortDuplicates(graph.duplicates),
  };
}
