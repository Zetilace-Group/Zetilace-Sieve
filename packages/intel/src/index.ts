export { IntelInputError } from "./errors.js";
export { importOsvSnapshot } from "./importer.js";
export { readOsvSnapshot } from "./osv.js";
export {
  getPackageMetadata,
  matchGraphVulnerabilities,
  matchVulnerableNodes,
  queryPackageAdvisories,
} from "./query.js";
export {
  isValidSemverVersion,
  isVersionAffected,
  matchesAffectedRange,
  matchesExplicitVersion,
  sortSemverVersions,
} from "./semver.js";
export {
  getIntelStatus,
  openReadOnlyIntelCache,
  resolveIntelCacheDbPath,
  writeIntelSnapshot,
} from "./store.js";
export {
  type AdvisoryMatch,
  DEFAULT_INTEL_CACHE_DIR,
  INTEL_CACHE_FILENAME,
  INTEL_CACHE_SCHEMA_VERSION,
  type IntelAdvisory,
  type IntelEcosystem,
  type IntelImportResult,
  type IntelPackageMetadata,
  type IntelSnapshotData,
  type IntelStatus,
  type NormalizedAffectedPackage,
  type OsvAffectedRange,
  type OsvRangeEvent,
  type OsvSeverity,
  type PackageMetadataRecord,
  type VulnerableDependencyMatch,
} from "./types.js";
