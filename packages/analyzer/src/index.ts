/**
 * `@zetilace/sieve-analyzer` — deterministic AST extraction, module
 * resolution, and usage ledger construction. Framework adapters build on this
 * core in Phase 4.
 */
export type {
  AdapterId,
  CodeBoundary,
  DiagnosticRecord,
  EvidenceRecord,
  ImportKind,
  PackageUsageRecord,
  ProofStrength,
  UsageStatus,
  WorkspaceInfo,
} from "@zetilace/sieve-graph";
export type {
  AdapterContext,
  AdapterSelection,
  AdapterWorkspace,
  CollectAdapterPlanOptions,
  FrameworkAdapter,
  NonImportUsage,
  WorkspaceAdapterPlan,
} from "./adapters/index.js";
export {
  classifyBoundary,
  classifyWorkspaceBoundary,
  collectWorkspaceAdapterPlan,
  detectAdapterIds,
  FRAMEWORK_ADAPTERS,
  getAdapter,
  mergeAdapterResolverOverrides,
  mergeResolverOverrideObjects,
  primaryAdapterId,
} from "./adapters/index.js";
export type {
  AnalyzeUsageOptions,
  UsageAnalysisResult,
  WorkspaceAdapterSummary,
} from "./analyze.js";
export { analyzeUsage } from "./analyze.js";
export type {
  ExtractedReference,
  ExtractFileOptions,
  ExtractionResult,
  ParserLanguage,
} from "./extractor.js";
export { extractFileImports, languageForFile } from "./extractor.js";
export type { UsageLedgerInput, UsageObservation } from "./ledger.js";
export { buildUsageLedger } from "./ledger.js";
export type { LineIndex, SourcePosition } from "./position.js";
export { createLineIndex, positionAt } from "./position.js";
export type {
  ModuleResolver,
  ModuleResolverOptions,
  ResolvedModuleKind,
  ResolvedModuleReference,
  ResolverOverrides,
} from "./resolver.js";
export {
  createModuleResolver,
  DEFAULT_RESOLVER_CONDITION_NAMES,
  DEFAULT_RESOLVER_EXTENSIONS,
  DEFAULT_RESOLVER_MAIN_FIELDS,
} from "./resolver.js";
export type { ScanOptions, ScanResult, SourceFile } from "./scanner.js";
export {
  collectSourceFiles,
  DEFAULT_IGNORED_DIRECTORIES,
  MAX_SOURCE_FILE_BYTES,
  SOURCE_FILE_EXTENSIONS,
} from "./scanner.js";
export { isNodeBuiltin, packageNameFromSpecifier } from "./specifier.js";
