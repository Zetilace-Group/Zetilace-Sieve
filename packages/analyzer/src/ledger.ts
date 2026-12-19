import type {
  AdapterId,
  CodeBoundary,
  DependencyGraph,
  DependencySection,
  DiagnosticRecord,
  EvidenceRecord,
  ImportKind,
  PackageUsageRecord,
  ProofStrength,
  UsageStatus,
  WorkspaceInfo,
} from "@zetilace/sieve-graph";
import {
  compareStringArrays,
  compareText,
  compareVersions,
  tracePackage,
} from "@zetilace/sieve-graph";

import { normalizeRelativeFile, workspaceForFile } from "./paths.js";

/**
 * One resolved, external or internal-workspace import observation collected by
 * the analyzer pipeline.
 */
export interface UsageObservation {
  workspace: string;
  /** POSIX path relative to the repository root. */
  file: string;
  line: number;
  column: number;
  specifier: string;
  /** Normalized npm package name (scoped name or first path segment). */
  packageName: string;
  importKind: ImportKind;
  boundary: CodeBoundary;
  proof: ProofStrength;
  adapter: AdapterId;
  resolvedPath?: string;
  note?: string;
}

export interface UsageLedgerInput {
  graph: DependencyGraph;
  observations: readonly UsageObservation[];
  /**
   * Analyzer diagnostics. Dynamic constructs and incomplete parse coverage are
   * mapped to their owning workspace so otherwise-unused declared packages are
   * classified as `INDETERMINATE` rather than guessed `UNUSED`.
   */
  diagnostics?: readonly DiagnosticRecord[];
  maxPathsPerPackage?: number;
}

const DEFAULT_MAX_PATHS = 5;

const SECTION_ORDER: readonly DependencySection[] = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
];

const RUNTIME_IMPORT_KINDS = new Set<ImportKind>([
  "esm-static",
  "esm-side-effect",
  "esm-re-export",
  "esm-dynamic-static-arg",
  "cjs-require",
  "jsx-runtime",
]);

const CONFIG_IMPORT_KINDS = new Set<ImportKind>(["config-plugin", "script-bin", "autolink-native"]);

const AMBIGUITY_DIAGNOSTIC_CODES = new Set<DiagnosticRecord["code"]>([
  "DYNAMIC_IMPORT",
  "DYNAMIC_REQUIRE",
  "EVAL_USAGE",
  "PARSE_FAILED",
  "FILE_TOO_LARGE",
]);

function declaredSectionsFor(workspace: WorkspaceInfo, packageName: string): DependencySection[] {
  const sections: DependencySection[] = [];
  const records: ReadonlyArray<[DependencySection, Readonly<Record<string, string>>]> = [
    ["dependencies", workspace.declaredDependencies],
    ["devDependencies", workspace.declaredDevDependencies],
    ["peerDependencies", workspace.declaredPeerDependencies],
    ["optionalDependencies", workspace.declaredOptionalDependencies],
  ];
  const bySection = new Map(records);
  for (const section of SECTION_ORDER) {
    const record = bySection.get(section);
    if (record !== undefined && Object.hasOwn(record, packageName)) {
      sections.push(section);
    }
  }
  return sections;
}

function ambiguousWorkspaces(
  graph: DependencyGraph,
  diagnostics: readonly DiagnosticRecord[],
): Set<string> {
  const result = new Set<string>();
  for (const diagnostic of diagnostics) {
    if (!AMBIGUITY_DIAGNOSTIC_CODES.has(diagnostic.code)) {
      continue;
    }
    if (diagnostic.file === undefined) {
      for (const workspace of graph.workspaces) {
        result.add(workspace.name);
      }
      continue;
    }
    const owner = workspaceForFile(graph.workspaces, diagnostic.file);
    if (owner !== undefined) {
      result.add(owner.name);
    }
  }
  return result;
}

function evidenceKey(evidence: EvidenceRecord): string {
  return [
    evidence.file,
    evidence.line,
    evidence.column,
    evidence.specifier,
    evidence.importKind,
    evidence.resolvedPath ?? "",
    evidence.boundary,
    evidence.proof,
    evidence.adapter,
    evidence.note ?? "",
  ].join("\u0000");
}

function compareEvidence(a: EvidenceRecord, b: EvidenceRecord): number {
  const byFile = compareText(a.file, b.file);
  if (byFile !== 0) {
    return byFile;
  }
  const byLine = a.line - b.line;
  if (byLine !== 0) {
    return byLine;
  }
  const byColumn = a.column - b.column;
  if (byColumn !== 0) {
    return byColumn;
  }
  const bySpecifier = compareText(a.specifier, b.specifier);
  if (bySpecifier !== 0) {
    return bySpecifier;
  }
  const byKind = compareText(a.importKind, b.importKind);
  if (byKind !== 0) {
    return byKind;
  }
  const byResolvedPath = compareText(a.resolvedPath ?? "", b.resolvedPath ?? "");
  if (byResolvedPath !== 0) {
    return byResolvedPath;
  }
  const byBoundary = compareText(a.boundary, b.boundary);
  if (byBoundary !== 0) {
    return byBoundary;
  }
  const byProof = compareText(a.proof, b.proof);
  if (byProof !== 0) {
    return byProof;
  }
  const byAdapter = compareText(a.adapter, b.adapter);
  if (byAdapter !== 0) {
    return byAdapter;
  }
  return compareText(a.note ?? "", b.note ?? "");
}

function toEvidence(observation: UsageObservation): EvidenceRecord {
  const evidence: EvidenceRecord = {
    file: normalizeRelativeFile(observation.file),
    line: observation.line,
    column: observation.column,
    specifier: observation.specifier,
    importKind: observation.importKind,
    boundary: observation.boundary,
    proof: observation.proof,
    adapter: observation.adapter,
  };
  if (observation.resolvedPath !== undefined) {
    evidence.resolvedPath = observation.resolvedPath;
  }
  if (observation.note !== undefined) {
    evidence.note = observation.note;
  }
  return evidence;
}

interface Classification {
  status: UsageStatus;
  runtimeUsed: boolean;
  typeOnlyUsed: boolean;
}

function classifyUsage(
  declared: boolean,
  internal: boolean,
  evidence: readonly EvidenceRecord[],
  ambiguous: boolean,
): Classification {
  const proven = evidence.filter((record) => record.proof !== "INDETERMINATE");
  const runtimeUsed = proven.some((record) => RUNTIME_IMPORT_KINDS.has(record.importKind));
  const typeOnlyUsed = proven.some((record) => record.importKind === "type-only");
  const configUsed = proven.some((record) => CONFIG_IMPORT_KINDS.has(record.importKind));

  if (internal) {
    return { status: "INTERNAL_WORKSPACE", runtimeUsed, typeOnlyUsed };
  }
  if (evidence.length > 0) {
    if (proven.length === 0) {
      return { status: "INDETERMINATE", runtimeUsed: false, typeOnlyUsed: false };
    }
    if (!declared) {
      return { status: "PHANTOM", runtimeUsed, typeOnlyUsed };
    }
    if (runtimeUsed || typeOnlyUsed) {
      return { status: "USED", runtimeUsed, typeOnlyUsed };
    }
    if (configUsed) {
      return { status: "CONFIG_OR_PLUGIN", runtimeUsed, typeOnlyUsed };
    }
    return { status: "USED", runtimeUsed, typeOnlyUsed };
  }
  if (!declared) {
    return { status: "UNUSED", runtimeUsed: false, typeOnlyUsed: false };
  }
  if (ambiguous) {
    return { status: "INDETERMINATE", runtimeUsed: false, typeOnlyUsed: false };
  }
  return { status: "UNUSED", runtimeUsed: false, typeOnlyUsed: false };
}

function versionsFromPaths(
  graph: DependencyGraph,
  paths: readonly (readonly string[])[],
): string[] {
  const nodeVersionById = new Map(graph.nodes.map((node) => [node.id, node.version]));
  const versions = new Set<string>();
  for (const pathNodes of paths) {
    const targetId = pathNodes[pathNodes.length - 1];
    if (targetId === undefined) {
      continue;
    }
    const version = nodeVersionById.get(targetId);
    if (version !== undefined) {
      versions.add(version);
    }
  }
  return [...versions].sort((a, b) => {
    const cmp = compareVersions(a, b);
    return cmp !== 0 ? cmp : compareText(a, b);
  });
}

/**
 * Reconciles the dependency graph with resolved source observations.
 *
 * Classification precedence:
 * 1. Internal workspace packages are always `INTERNAL_WORKSPACE`.
 * 2. Undeclared observed packages are `PHANTOM`.
 * 3. Declared observed packages are `USED` (including type-only usage) or
 *    `CONFIG_OR_PLUGIN` when only config/script/native evidence exists.
 * 4. Declared packages without evidence become `INDETERMINATE` when their
 *    workspace has dynamic-construct or incomplete-parse diagnostics;
 *    otherwise they are `UNUSED`.
 */
export function buildUsageLedger(input: UsageLedgerInput): PackageUsageRecord[] {
  const { graph } = input;
  const maxPaths = Math.max(0, Math.floor(input.maxPathsPerPackage ?? DEFAULT_MAX_PATHS));
  const ambiguous = ambiguousWorkspaces(graph, input.diagnostics ?? []);

  const workspaces = [...graph.workspaces].sort((a, b) => {
    const byName = compareText(a.name, b.name);
    return byName !== 0 ? byName : compareText(a.path, b.path);
  });
  const workspaceNames = new Set(workspaces.map((workspace) => workspace.name));

  const internalNames = new Set<string>();
  for (const workspace of graph.workspaces) {
    internalNames.add(workspace.name);
  }
  for (const node of graph.nodes) {
    if (node.isInternal) {
      internalNames.add(node.name);
    }
  }

  const observationsByWorkspace = new Map<string, Map<string, UsageObservation[]>>();
  for (const observation of input.observations) {
    if (!workspaceNames.has(observation.workspace)) {
      continue;
    }
    let byPackage = observationsByWorkspace.get(observation.workspace);
    if (byPackage === undefined) {
      byPackage = new Map<string, UsageObservation[]>();
      observationsByWorkspace.set(observation.workspace, byPackage);
    }
    let list = byPackage.get(observation.packageName);
    if (list === undefined) {
      list = [];
      byPackage.set(observation.packageName, list);
    }
    list.push(observation);
  }

  const records: PackageUsageRecord[] = [];
  for (const workspace of workspaces) {
    const observed = observationsByWorkspace.get(workspace.name);
    const packageNames = new Set<string>();
    for (const key of Object.keys(workspace.declaredDependencies)) {
      packageNames.add(key);
    }
    for (const key of Object.keys(workspace.declaredDevDependencies)) {
      packageNames.add(key);
    }
    for (const key of Object.keys(workspace.declaredPeerDependencies)) {
      packageNames.add(key);
    }
    for (const key of Object.keys(workspace.declaredOptionalDependencies)) {
      packageNames.add(key);
    }
    if (observed !== undefined) {
      for (const packageName of observed.keys()) {
        packageNames.add(packageName);
      }
    }

    for (const packageName of [...packageNames].sort(compareText)) {
      const declaredSections = declaredSectionsFor(workspace, packageName);
      const declared = declaredSections.length > 0;
      const rawObservations = observed?.get(packageName) ?? [];
      const evidenceMap = new Map<string, EvidenceRecord>();
      for (const observation of rawObservations) {
        const evidence = toEvidence(observation);
        evidenceMap.set(evidenceKey(evidence), evidence);
      }
      const evidence = [...evidenceMap.values()].sort(compareEvidence);
      if (!declared && evidence.length === 0) {
        continue;
      }

      const internal = internalNames.has(packageName);
      const classification = classifyUsage(
        declared,
        internal,
        evidence,
        ambiguous.has(workspace.name),
      );

      const traced = tracePackage(graph, packageName, {
        workspace: workspace.name,
        maxPaths,
      });
      const shortestPaths = traced.paths
        .map((pathNodes) => [...pathNodes])
        .sort(compareStringArrays);
      const resolvedVersions = versionsFromPaths(graph, shortestPaths);

      records.push({
        workspace: workspace.name,
        packageName,
        declaredSections,
        resolvedVersions,
        status: classification.status,
        runtimeUsed: classification.runtimeUsed,
        typeOnlyUsed: classification.typeOnlyUsed,
        evidence,
        shortestPaths,
      });
    }
  }

  return records.sort((a, b) => {
    const byWorkspace = compareText(a.workspace, b.workspace);
    return byWorkspace !== 0 ? byWorkspace : compareText(a.packageName, b.packageName);
  });
}
