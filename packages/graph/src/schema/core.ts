/**
 * Canonical data contracts for Zetilace Sieve (`schemaVersion: "1.0.0"`).
 *
 * Source of truth: `docs/SCHEMA.md`. Do not rename fields ad-hoc across
 * packages; breaking changes require a major `schemaVersion` bump.
 */

export const SCHEMA_VERSION = "1.0.0" as const;

export type SchemaVersion = typeof SCHEMA_VERSION;

export type LockfileKind = "npm" | "pnpm" | "yarn-v1" | "yarn-berry" | "bun-text" | "none";

export type AdapterId = "node" | "react" | "next" | "expo";

export type DependencySection =
  "dependencies" | "devDependencies" | "peerDependencies" | "optionalDependencies" | "transitive";

export type UsageStatus =
  "USED" | "CONFIG_OR_PLUGIN" | "INTERNAL_WORKSPACE" | "UNUSED" | "PHANTOM" | "INDETERMINATE";

export type ImportKind =
  | "esm-static"
  | "esm-side-effect"
  | "esm-re-export"
  | "esm-dynamic-static-arg"
  | "cjs-require"
  | "jsx-runtime"
  | "type-only"
  | "config-plugin"
  | "script-bin"
  | "autolink-native";

export type CodeBoundary = "client" | "server" | "shared" | "unknown";

export type ProofStrength = "PROVEN" | "ADAPTER" | "INDETERMINATE";

export interface WorkspaceInfo {
  name: string;
  /** POSIX relative path; `"."` for the repository root. */
  path: string;
  adapters: AdapterId[];
  declaredDependencies: Record<string, string>;
  declaredDevDependencies: Record<string, string>;
  declaredPeerDependencies: Record<string, string>;
  declaredOptionalDependencies: Record<string, string>;
}

export interface DependencyNode {
  /** `<name>@<version>` or `<name>@workspace:<path>`. */
  id: string;
  name: string;
  version: string;
  isInternal: boolean;
  isDevOnly: boolean;
  isOptional: boolean;
  directInWorkspaces: string[];
  /** `0` = workspace, `1` = direct, `2+` = transitive. */
  minDepth: number;
}

export interface DependencyEdge {
  /** `node.id` or `workspace:<name>`. */
  from: string;
  to: string;
  kind: DependencySection;
  range?: string;
}

export interface DependencyGraph {
  lockfile: LockfileKind;
  workspaces: WorkspaceInfo[];
  nodes: DependencyNode[];
  edges: DependencyEdge[];
  cycles: string[][];
  duplicates: Array<{ name: string; versions: string[] }>;
}

export interface EvidenceRecord {
  file: string;
  line: number;
  column: number;
  specifier: string;
  resolvedPath?: string;
  importKind: ImportKind;
  boundary: CodeBoundary;
  proof: ProofStrength;
  adapter: AdapterId;
  note?: string;
}

export interface PackageUsageRecord {
  workspace: string;
  packageName: string;
  declaredSections: DependencySection[];
  resolvedVersions: string[];
  status: UsageStatus;
  runtimeUsed: boolean;
  typeOnlyUsed: boolean;
  evidence: EvidenceRecord[];
  shortestPaths: string[][];
}

export interface DiagnosticRecord {
  code:
    | "DYNAMIC_IMPORT"
    | "DYNAMIC_REQUIRE"
    | "EVAL_USAGE"
    | "UNRESOLVED_SPECIFIER"
    | "PARSE_FALLBACK_FLOW"
    | "PARSE_FAILED"
    | "FILE_TOO_LARGE"
    | "LOCKFILE_MISSING"
    | "LOCKFILE_PARTIAL";
  severity: "info" | "warning";
  message: string;
  file?: string;
  line?: number;
  column?: number;
  packageName?: string;
}

/** v0.2 Reachability Contract */
export interface ReachabilityProof {
  advisoryId: string;
  packageName: string;
  affectedVersion: string;
  vulnerableSymbols: string[];
  status: "REACHABLE" | "UNREACHABLE" | "INDETERMINATE";
  entryPoint?: string;
  boundary?: CodeBoundary;
  callChain: Array<{ file: string; line: number; symbol: string }>;
  reason: string;
}

/** v0.3 Change Impact Contract */
export interface ChangeImpactRecord {
  packageName: string;
  fromVersion: string;
  toVersion: string;
  symbol: string;
  changeKind: "REMOVED" | "SIGNATURE_CHANGED" | "TYPE_INCOMPATIBLE" | "ADDED";
  affectedUsages: Array<{ file: string; line: number; column: number }>;
}

export interface SieveSummary {
  workspaceCount: number;
  totalNodes: number;
  directDeclaredCount: number;
  transitiveCount: number;
  duplicatePackageCount: number;
  cycleCount: number;
  usedCount: number;
  configOrPluginCount: number;
  unusedCount: number;
  phantomCount: number;
  indeterminateCount: number;
  /** v0.2 / v0.3 counters (optional). */
  reachableCount?: number;
  unreachableCount?: number;
  impactedCallSiteCount?: number;
}

export interface SieveReport {
  schemaVersion: SchemaVersion;
  tool: {
    name: "Zetilace Sieve";
    version: string;
  };
  /** Omitted in deterministic snapshot mode. */
  generatedAt?: string;
  repository: {
    rootName: string;
    lockfile: LockfileKind;
    adapters: AdapterId[];
    offline: boolean;
  };
  summary: SieveSummary;
  graph: DependencyGraph;
  usage: PackageUsageRecord[];
  diagnostics: DiagnosticRecord[];
  reachability?: ReachabilityProof[];
  impact?: ChangeImpactRecord[];
}
