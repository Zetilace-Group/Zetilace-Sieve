import type { AdapterSelection } from "@zetilace/sieve-analyzer";
import type { ReachabilityProof } from "@zetilace/sieve-graph";

export interface ReachabilityOptions {
  /** Path to the local SQLite intel cache (for example `.sieve/intel.sqlite`). */
  cacheDbPath: string;
  /** Framework adapter selection used for entry points and boundaries. */
  adapter?: AdapterSelection;
}

export interface ReachabilityAnalysisResult {
  /** Deterministically sorted proofs, one per matched advisory/package/version. */
  proofs: ReachabilityProof[];
  /** Workspaces that had matching advisories and a scoped TypeScript program. */
  analyzedWorkspaces: string[];
  /** Number of distinct advisories matched against the dependency graph. */
  matchedAdvisories: number;
}
