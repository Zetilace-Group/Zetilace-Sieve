export { analyzeImpact } from "./analyze.js";
export { diffApiSurfaces } from "./diff.js";
export { extractPackageApiSurface } from "./loader.js";
export type { UsageLocation } from "./mapper.js";
export { mapAffectedUsages } from "./mapper.js";
export { buildCompilerOptions, loadTypeScript } from "./program.js";
export type {
  AnalyzeImpactOptions,
  ApiCallSignature,
  ApiParameter,
  ApiSurfaceChange,
  ApiSymbol,
  ApiSymbolKind,
  ImpactAnalysisResult,
  LoadSurfaceOptions,
  PackageApiSurface,
} from "./types.js";
export { ImpactInputError } from "./types.js";
