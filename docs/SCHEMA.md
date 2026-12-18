# Canonical Data Schema — `1.0.0`

All packages (`graph`, `analyzer`, `intel`, `reachability`, `impact`, `reporter`, `cli`, `mcp`) MUST conform to these TypeScript contracts. Do not rename fields ad-hoc across packages.

## 1. Determinism Rules
1. All file paths are POSIX relative paths from `repoRoot` (use `/`, no leading `./`, no absolute machine paths in JSON output).
2. Arrays MUST be sorted deterministically before serialization:
   - `workspaces` by `name` (then `path`)
   - `packages` by `id` (`<name>@<version>`)
   - `edges` by `from`, `to`, `kind`
   - `usage` by `workspace`, `packageName`
   - `evidence` by `file`, `line`, `column`, `specifier`
   - `diagnostics` by `code`, `file`, `line`, `packageName`
3. `schemaVersion` is fixed at `"1.0.0"`. Breaking changes require bumping major version and updating this document.

## 2. Core TypeScript Interfaces
```ts
export type SchemaVersion = "1.0.0";

export type LockfileKind =
  | "npm"
  | "pnpm"
  | "yarn-v1"
  | "yarn-berry"
  | "bun-text"
  | "none";

export type AdapterId = "node" | "react" | "next" | "expo";

export type DependencySection =
  | "dependencies"
  | "devDependencies"
  | "peerDependencies"
  | "optionalDependencies"
  | "transitive";

export type UsageStatus =
  | "USED"
  | "CONFIG_OR_PLUGIN"
  | "INTERNAL_WORKSPACE"
  | "UNUSED"
  | "PHANTOM"
  | "INDETERMINATE";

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
  path: string; // POSIX relative path; "." for root
  adapters: AdapterId[];
  declaredDependencies: Record<string, string>;
  declaredDevDependencies: Record<string, string>;
  declaredPeerDependencies: Record<string, string>;
  declaredOptionalDependencies: Record<string, string>;
}

export interface DependencyNode {
  id: string; // "<name>@<version>" or "<name>@workspace:<path>"
  name: string;
  version: string;
  isInternal: boolean;
  isDevOnly: boolean;
  isOptional: boolean;
  directInWorkspaces: string[];
  minDepth: number; // 0 = workspace, 1 = direct, 2+ = transitive
}

export interface DependencyEdge {
  from: string; // node.id or "workspace:<name>"
  to: string;   // node.id
  kind: DependencySection;
  range?: string;
}

export interface DependencyGraph {
  lockfile: LockfileKind;
  workspaces: WorkspaceInfo[];
  nodes: DependencyNode[];
  edges: DependencyEdge[];
  cycles: string[][]; // canonical rotated node.id cycles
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
  shortestPaths: string[][]; // from workspace root to package id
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

// v0.2 Reachability Contract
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

// v0.3 Change Impact Contract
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
  // Optional v0.2 / v0.3 counters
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
  generatedAt?: string; // omitted in deterministic snapshot mode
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
```

## 3. SARIF Mapping (for GitHub Code Scanning / CI)
- `PHANTOM` → level `"error"`, ruleId `"sieve/phantom-dependency"`
- `UNUSED` → level `"warning"`, ruleId `"sieve/unused-dependency"`
- `INDETERMINATE` → level `"note"`, ruleId `"sieve/indeterminate-usage"`
- `REACHABLE` *(v0.2)* → level `"error"`, ruleId `"sieve/reachable-vulnerability"`
- `UNREACHABLE` *(v0.2)* → omitted from errors (available in JSON & editorial HTML proof tables).