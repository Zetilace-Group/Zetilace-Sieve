import type { ChangeImpactRecord } from "@zetilace/sieve-graph";

/** Thrown for invalid or missing local package inputs (CLI exit code `2`). */
export class ImpactInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImpactInputError";
  }
}

export type ApiSymbolKind =
  | "function"
  | "method"
  | "class"
  | "interface"
  | "type"
  | "variable"
  | "property"
  | "enum"
  | "namespace";

export interface ApiParameter {
  name: string;
  type: string;
  optional: boolean;
  rest: boolean;
}

export interface ApiCallSignature {
  parameters: ApiParameter[];
  returnType: string;
  typeParameters: string[];
}

export interface ApiSymbol {
  kind: ApiSymbolKind;
  callSignatures: ApiCallSignature[];
  /** Canonical structural shape for non-callable symbols or extra markers. */
  shape: string;
}

export interface PackageApiSurface {
  packageName?: string;
  /** Resolved package version or `"unknown"` when no metadata is available. */
  version: string;
  /** Public exported symbols keyed by public symbol name (`Class.method` for members). */
  symbols: Record<string, ApiSymbol>;
}

export interface ApiSurfaceChange {
  symbol: string;
  kind: ApiSymbolKind;
  changeKind: ChangeImpactRecord["changeKind"];
}

export interface LoadSurfaceOptions {
  packageName?: string;
  repoDir?: string;
  searchDirs?: readonly string[];
}

export interface AnalyzeImpactOptions {
  packageName: string;
  /** Baseline local package directory, `.d.ts` file, `.tgz` tarball, or offline version. */
  from: string;
  /** Target local package directory, `.d.ts` file, `.tgz` tarball, or offline version. */
  to: string;
  /** Repository directory whose source call sites are mapped. */
  repoDir: string;
  /** Additional directories searched for offline `node_modules` or package tarballs. */
  searchDirs?: readonly string[];
}

export interface ImpactAnalysisResult {
  packageName: string;
  fromVersion: string;
  toVersion: string;
  fromSymbolCount: number;
  toSymbolCount: number;
  changes: ApiSurfaceChange[];
  records: ChangeImpactRecord[];
  impactedCallSiteCount: number;
  impactedFiles: string[];
  scannedSourceFiles: number;
}
