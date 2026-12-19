import type { DatabaseSync } from "node:sqlite";

import { compareText, type DependencyGraph, type DependencyNode } from "@zetilace/sieve-graph";

import { IntelInputError } from "./errors.js";
import { isVersionAffected } from "./semver.js";
import { openReadOnlyIntelCache } from "./store.js";
import type {
  AdvisoryMatch,
  OsvAffectedRange,
  OsvSeverity,
  PackageMetadataRecord,
  VulnerableDependencyMatch,
} from "./types.js";

type Row = Record<string, unknown>;

interface StoredAffectedRow {
  advisoryId: string;
  summary: string | null;
  details: string | null;
  aliases: string[];
  severity: OsvSeverity[];
  severityLabel: string | null;
  affectedRanges: OsvAffectedRange[];
  versions: string[];
  fixedVersion: string | null;
  fixedVersions: string[];
  affectedSymbols: string[];
  imports: string[];
  modifiedAt: string;
  source: string;
  packageName: string;
}

const AFFECTED_SELECT = `
  SELECT
    a.id AS advisory_id,
    a.summary AS summary,
    a.details AS details,
    a.aliases_json AS aliases_json,
    a.severity_json AS severity_json,
    a.severity_label AS severity_label,
    a.modified_at AS modified_at,
    a.source AS source,
    f.package_name AS package_name,
    f.affected_ranges_json AS affected_ranges_json,
    f.versions_json AS versions_json,
    f.fixed_version AS fixed_version,
    f.fixed_versions_json AS fixed_versions_json,
    f.affected_symbols_json AS affected_symbols_json,
    f.imports_json AS imports_json
  FROM advisories a
  JOIN advisory_affected f ON f.advisory_id = a.id
`;

function text(row: Row, key: string): string {
  const value = row[key];
  return typeof value === "string" ? value : "";
}

function nullableText(row: Row, key: string): string | null {
  const value = row[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function parseJsonArray<T>(row: Row, key: string, dbPath: string): T[] {
  const raw = text(row, key);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error("expected an array");
    }
    return parsed as T[];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new IntelInputError(`Corrupt intel cache field ${key} in ${dbPath}: ${message}`);
  }
}

function readAffectedRows(
  db: DatabaseSync,
  packageName: string,
  dbPath: string,
): StoredAffectedRow[] {
  const rows = db
    .prepare(`${AFFECTED_SELECT} WHERE f.package_name = ? AND f.ecosystem = 'npm' ORDER BY a.id`)
    .all(packageName);
  return rows.map((row) => ({
    advisoryId: text(row, "advisory_id"),
    summary: nullableText(row, "summary"),
    details: nullableText(row, "details"),
    aliases: parseJsonArray<string>(row, "aliases_json", dbPath),
    severity: parseJsonArray<OsvSeverity>(row, "severity_json", dbPath),
    severityLabel: nullableText(row, "severity_label"),
    affectedRanges: parseJsonArray<OsvAffectedRange>(row, "affected_ranges_json", dbPath),
    versions: parseJsonArray<string>(row, "versions_json", dbPath),
    fixedVersion: nullableText(row, "fixed_version"),
    fixedVersions: parseJsonArray<string>(row, "fixed_versions_json", dbPath),
    affectedSymbols: parseJsonArray<string>(row, "affected_symbols_json", dbPath),
    imports: parseJsonArray<string>(row, "imports_json", dbPath),
    modifiedAt: text(row, "modified_at"),
    source: text(row, "source"),
    packageName: text(row, "package_name"),
  }));
}

function toAdvisoryMatch(row: StoredAffectedRow, version: string): AdvisoryMatch {
  return {
    advisoryId: row.advisoryId,
    packageName: row.packageName,
    version,
    summary: row.summary,
    details: row.details,
    aliases: row.aliases,
    severity: row.severity,
    severityLabel: row.severityLabel,
    affectedRanges: row.affectedRanges,
    fixedVersion: row.fixedVersion,
    fixedVersions: row.fixedVersions,
    affectedSymbols: row.affectedSymbols,
    imports: row.imports,
    modifiedAt: row.modifiedAt,
    source: row.source,
  };
}

/** Returns cached advisories whose npm ranges or explicit versions affect `version`. */
export function queryPackageAdvisories(
  cacheDbPath: string,
  packageName: string,
  version: string,
): AdvisoryMatch[] {
  const trimmedName = packageName.trim();
  if (trimmedName.length === 0) {
    throw new IntelInputError("Package name must not be empty.");
  }
  const db = openReadOnlyIntelCache(cacheDbPath);
  try {
    return readAffectedRows(db, trimmedName, cacheDbPath)
      .filter((row) => isVersionAffected(version, row.affectedRanges, row.versions))
      .map((row) => toAdvisoryMatch(row, version));
  } finally {
    db.close();
  }
}

/**
 * Matches concrete dependency graph nodes against cached advisories using
 * semver event evaluation and explicit OSV version lists.
 */
export function matchVulnerableNodes(
  cacheDbPath: string,
  nodes: readonly DependencyNode[],
): VulnerableDependencyMatch[] {
  const db = openReadOnlyIntelCache(cacheDbPath);
  const rowsByPackage = new Map<string, StoredAffectedRow[]>();
  const matchesByKey = new Map<string, VulnerableDependencyMatch>();
  try {
    for (const node of nodes) {
      if (node.isInternal || node.version.startsWith("workspace:")) {
        continue;
      }
      let rows = rowsByPackage.get(node.name);
      if (rows === undefined) {
        rows = readAffectedRows(db, node.name, cacheDbPath);
        rowsByPackage.set(node.name, rows);
      }
      for (const row of rows) {
        if (!isVersionAffected(node.version, row.affectedRanges, row.versions)) {
          continue;
        }
        const key = `${node.id}\u0000${row.advisoryId}`;
        if (!matchesByKey.has(key)) {
          matchesByKey.set(key, {
            nodeId: node.id,
            ...toAdvisoryMatch(row, node.version),
          });
        }
      }
    }
  } finally {
    db.close();
  }
  return [...matchesByKey.values()].sort(
    (left, right) =>
      compareText(left.advisoryId, right.advisoryId) ||
      compareText(left.nodeId, right.nodeId) ||
      compareText(left.packageName, right.packageName) ||
      compareText(left.version, right.version),
  );
}

export function matchGraphVulnerabilities(
  cacheDbPath: string,
  graph: DependencyGraph,
): VulnerableDependencyMatch[] {
  return matchVulnerableNodes(cacheDbPath, graph.nodes);
}

function metadataFromRow(row: Row, dbPath: string): PackageMetadataRecord {
  const packageName = text(row, "package_name");
  if (packageName.length === 0) {
    throw new IntelInputError(`Corrupt intel cache metadata row in ${dbPath}.`);
  }
  const rawVersion = text(row, "version");
  const rawDeprecated = row["deprecated"];
  return {
    packageName,
    version: rawVersion.length > 0 ? rawVersion : null,
    license: nullableText(row, "license"),
    deprecated: rawDeprecated === 1 || rawDeprecated === true,
    deprecatedMessage: nullableText(row, "deprecated_message"),
    modifiedAt: nullableText(row, "modified_at"),
    source: text(row, "source"),
  };
}

/**
 * Looks up package metadata in the local cache, preferring a version-specific
 * row and falling back to package-level metadata (`version: null`).
 */
export function getPackageMetadata(
  cacheDbPath: string,
  packageName: string,
  version?: string,
): PackageMetadataRecord | null {
  const trimmedName = packageName.trim();
  if (trimmedName.length === 0) {
    throw new IntelInputError("Package name must not be empty.");
  }
  const db = openReadOnlyIntelCache(cacheDbPath);
  try {
    const select = db.prepare(`
      SELECT package_name, version, license, deprecated, deprecated_message, modified_at, source
      FROM package_metadata
      WHERE package_name = ? AND ecosystem = 'npm' AND version = ?
    `);
    const trimmedVersion = version?.trim() ?? "";
    if (trimmedVersion.length > 0 && trimmedVersion !== "*") {
      const versionRow = select.get(trimmedName, trimmedVersion);
      if (versionRow !== undefined) {
        return metadataFromRow(versionRow, cacheDbPath);
      }
    }
    const packageRow = select.get(trimmedName, "");
    return packageRow === undefined ? null : metadataFromRow(packageRow, cacheDbPath);
  } finally {
    db.close();
  }
}
