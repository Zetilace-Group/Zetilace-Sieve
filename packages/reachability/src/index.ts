/**
 * `@zetilace/sieve-reachability` — lazy, scoped TypeScript call-graph
 * reachability proofs for vulnerable dependencies.
 */

export { analyzeReachability } from "./analyze.js";
export { buildCompilerOptions, loadTypeScript, toRepoRelativePath } from "./program.js";
export type {
  ReachabilityAnalysisResult,
  ReachabilityOptions,
} from "./types.js";
