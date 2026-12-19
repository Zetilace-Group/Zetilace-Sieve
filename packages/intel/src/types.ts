export const INTEL_CACHE_SCHEMA_VERSION = 1;

export const INTEL_CACHE_FILENAME = "intel.sqlite";

/** Repository-local default cache directory used by the CLI. */
export const DEFAULT_INTEL_CACHE_DIR = ".sieve";

export type IntelEcosystem = "npm";

export interface OsvSeverity {
  type: string;
  score: string;
}

export interface OsvRangeEvent {
  introduced?: string;
  fixed?: string;
  last_affected?: string;
  limit?: string;
}

export interface OsvAffectedRange {
  type: string;
  events: OsvRangeEvent[];
}

export interface NormalizedAffectedPackage {
  packageName: string;
  ecosystem: IntelEcosystem;
  affectedRanges: OsvAffectedRange[];
  versions: string[];
  fixedVersion: string | null;
  fixedVersions: string[];
  affectedSymbols: string[];
  imports: string[];
}

export interface IntelAdvisory {
  id: string;
  summary: string | null;
  details: string | null;
  aliases: string[];
  severity: OsvSeverity[];
  severityLabel: string | null;
  publishedAt: string | null;
  modifiedAt: string;
  withdrawnAt: string | null;
  source: string;
  affected: NormalizedAffectedPackage[];
}

export interface IntelPackageMetadata {
  packageName: string;
  ecosystem: IntelEcosystem;
  /** Empty string stores package-level metadata rather than a version-specific row. */
  version: string;
  license: string | null;
  deprecated: boolean;
  deprecatedMessage: string | null;
  modifiedAt: string | null;
  source: string;
}

export interface IntelSnapshotData {
  filesScanned: number;
  advisories: IntelAdvisory[];
  packageMetadata: IntelPackageMetadata[];
  skippedAdvisories: number;
  skippedPackageMetadata: number;
}

export interface IntelImportResult {
  filesScanned: number;
  advisoriesImported: number;
  affectedEntriesImported: number;
  packageMetadataImported: number;
  skippedAdvisories: number;
  skippedPackageMetadata: number;
}

export interface IntelStatus {
  initialized: boolean;
  schemaVersion: number | null;
  advisoryCount: number;
  affectedEntryCount: number;
  packageMetadataCount: number;
  latestModifiedAt: string | null;
  sources: string[];
}

export interface AdvisoryMatch {
  advisoryId: string;
  packageName: string;
  version: string;
  summary: string | null;
  details: string | null;
  aliases: string[];
  severity: OsvSeverity[];
  severityLabel: string | null;
  affectedRanges: OsvAffectedRange[];
  fixedVersion: string | null;
  fixedVersions: string[];
  affectedSymbols: string[];
  imports: string[];
  modifiedAt: string;
  source: string;
}

export interface VulnerableDependencyMatch extends AdvisoryMatch {
  nodeId: string;
}

export interface PackageMetadataRecord {
  packageName: string;
  /** `null` when the cache holds package-level metadata without a version row. */
  version: string | null;
  license: string | null;
  deprecated: boolean;
  deprecatedMessage: string | null;
  modifiedAt: string | null;
  source: string;
}
