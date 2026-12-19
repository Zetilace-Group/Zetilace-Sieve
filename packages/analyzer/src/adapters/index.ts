export type {
  AdapterSelection,
  CollectAdapterPlanOptions,
  WorkspaceAdapterPlan,
} from "./registry.js";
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
} from "./registry.js";
export type {
  AdapterContext,
  AdapterWorkspace,
  FrameworkAdapter,
  NonImportUsage,
} from "./types.js";
