import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { DatabaseSync as SqliteDatabase } from "node:sqlite";

import { compareText } from "@zetilace/sieve-graph";

import { IntelInputError } from "./errors.js";
import {
  INTEL_CACHE_FILENAME,
  INTEL_CACHE_SCHEMA_VERSION,
  type IntelImportResult,
  type IntelSnapshotData,
  type IntelStatus,
} from "./types.js";

// tsup/esbuild strips the `node:` prefix from built-ins it does not recognize,
// which breaks `node:sqlite`; load it through createRequire to keep the specifier intact.
// Node 22 prints an ExperimentalWarning for `node:sqlite` on first load; it is a
// runtime implementation detail, not CLI output, so filter only that exact warning.
const requireSqlite = createRequire(import.meta.url);

function loadSqliteModule(): typeof import("node:sqlite") {
  const originalEmitWarning = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...args: unknown[]) => {
    const message = typeof warning === "string" ? warning : warning.message;
    if (message.startsWith("SQLite is an experimental feature")) {
      return;
    }
    Reflect.apply(originalEmitWarning, process, [warning, ...args]);
  }) as typeof process.emitWarning;
  try {
    return requireSqlite("node:sqlite") as typeof import("node:sqlite");
  } finally {
    process.emitWarning = originalEmitWarning;
  }
}

const { DatabaseSync } = loadSqliteModule();

/** Resolves the SQLite cache file path inside a user-facing cache directory. */
export function resolveIntelCacheDbPath(cacheDir: string): string {
  return path.join(path.resolve(cacheDir), INTEL_CACHE_FILENAME);
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS advisories (
  id TEXT PRIMARY KEY,
  summary TEXT,
  details TEXT,
  aliases_json TEXT NOT NULL,
  severity_json TEXT NOT NULL,
  severity_label TEXT,
  published_at TEXT,
  modified_at TEXT NOT NULL,
  withdrawn_at TEXT,
  source TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS advisory_affected (
  advisory_id TEXT NOT NULL REFERENCES advisories(id) ON DELETE CASCADE,
  package_name TEXT NOT NULL,
  ecosystem TEXT NOT NULL,
  affected_ranges_json TEXT NOT NULL,
  versions_json TEXT NOT NULL,
  fixed_version TEXT,
  fixed_versions_json TEXT NOT NULL,
  affected_symbols_json TEXT NOT NULL,
  imports_json TEXT NOT NULL,
  PRIMARY KEY (advisory_id, package_name, ecosystem)
);

CREATE INDEX IF NOT EXISTS idx_advisory_affected_package
  ON advisory_affected (package_name, ecosystem);

CREATE TABLE IF NOT EXISTS package_metadata (
  package_name TEXT NOT NULL,
  ecosystem TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '',
  license TEXT,
  deprecated INTEGER NOT NULL DEFAULT 0,
  deprecated_message TEXT,
  modified_at TEXT,
  source TEXT NOT NULL,
  PRIMARY KEY (package_name, ecosystem, version)
);
`;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readExistingSchemaVersion(db: SqliteDatabase): number | null {
  const table = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'")
    .get();
  if (table === undefined) {
    return null;
  }
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  if (row === undefined) {
    throw new IntelInputError("Intel cache metadata is missing schema_version.");
  }
  const raw = typeof row["value"] === "string" ? row["value"] : "";
  const version = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(version) || String(version) !== raw) {
    throw new IntelInputError(`Intel cache has invalid schema_version value: ${raw}`);
  }
  return version;
}

function assertSupportedSchemaVersion(version: number): void {
  if (version !== INTEL_CACHE_SCHEMA_VERSION) {
    throw new IntelInputError(
      `Unsupported intel cache schema version ${version} (expected ${INTEL_CACHE_SCHEMA_VERSION}).`,
    );
  }
}

function ensureWritableSchema(db: SqliteDatabase): void {
  const existingVersion = readExistingSchemaVersion(db);
  if (existingVersion !== null) {
    assertSupportedSchemaVersion(existingVersion);
  }
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA_SQL);
  if (existingVersion === null) {
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)").run(
      String(INTEL_CACHE_SCHEMA_VERSION),
    );
  }
}

function resolveWritablePath(dbPath: string): string {
  if (dbPath === ":memory:") {
    return dbPath;
  }
  const resolved = path.resolve(dbPath);
  try {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  } catch (error) {
    throw new IntelInputError(
      `Unable to create intel cache directory for ${dbPath}: ${errorMessage(error)}`,
    );
  }
  return resolved;
}

/** Writes a normalized offline snapshot into the local SQLite cache atomically. */
export function writeIntelSnapshot(dbPath: string, snapshot: IntelSnapshotData): IntelImportResult {
  const resolvedDbPath = resolveWritablePath(dbPath);
  let db: SqliteDatabase | null = null;
  try {
    db = new DatabaseSync(resolvedDbPath);
    ensureWritableSchema(db);

    const upsertAdvisory = db.prepare(`
      INSERT INTO advisories (
        id, summary, details, aliases_json, severity_json, severity_label,
        published_at, modified_at, withdrawn_at, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        summary = excluded.summary,
        details = excluded.details,
        aliases_json = excluded.aliases_json,
        severity_json = excluded.severity_json,
        severity_label = excluded.severity_label,
        published_at = excluded.published_at,
        modified_at = excluded.modified_at,
        withdrawn_at = excluded.withdrawn_at,
        source = excluded.source
    `);
    const deleteAffected = db.prepare("DELETE FROM advisory_affected WHERE advisory_id = ?");
    const insertAffected = db.prepare(`
      INSERT INTO advisory_affected (
        advisory_id, package_name, ecosystem, affected_ranges_json, versions_json,
        fixed_version, fixed_versions_json, affected_symbols_json, imports_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const upsertMetadata = db.prepare(`
      INSERT INTO package_metadata (
        package_name, ecosystem, version, license, deprecated, deprecated_message,
        modified_at, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(package_name, ecosystem, version) DO UPDATE SET
        license = excluded.license,
        deprecated = excluded.deprecated,
        deprecated_message = excluded.deprecated_message,
        modified_at = excluded.modified_at,
        source = excluded.source
    `);

    let affectedEntriesImported = 0;
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const advisory of snapshot.advisories) {
        upsertAdvisory.run(
          advisory.id,
          advisory.summary,
          advisory.details,
          JSON.stringify(advisory.aliases),
          JSON.stringify(advisory.severity),
          advisory.severityLabel,
          advisory.publishedAt,
          advisory.modifiedAt,
          advisory.withdrawnAt,
          advisory.source,
        );
        deleteAffected.run(advisory.id);
        for (const affected of advisory.affected) {
          insertAffected.run(
            advisory.id,
            affected.packageName,
            affected.ecosystem,
            JSON.stringify(affected.affectedRanges),
            JSON.stringify(affected.versions),
            affected.fixedVersion,
            JSON.stringify(affected.fixedVersions),
            JSON.stringify(affected.affectedSymbols),
            JSON.stringify(affected.imports),
          );
          affectedEntriesImported += 1;
        }
      }
      for (const metadata of snapshot.packageMetadata) {
        upsertMetadata.run(
          metadata.packageName,
          metadata.ecosystem,
          metadata.version,
          metadata.license,
          metadata.deprecated ? 1 : 0,
          metadata.deprecatedMessage,
          metadata.modifiedAt,
          metadata.source,
        );
      }
      db.exec("COMMIT");
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Preserve the original write failure.
      }
      throw error;
    }

    return {
      filesScanned: snapshot.filesScanned,
      advisoriesImported: snapshot.advisories.length,
      affectedEntriesImported,
      packageMetadataImported: snapshot.packageMetadata.length,
      skippedAdvisories: snapshot.skippedAdvisories,
      skippedPackageMetadata: snapshot.skippedPackageMetadata,
    };
  } catch (error) {
    if (error instanceof IntelInputError) {
      throw error;
    }
    throw new IntelInputError(`Unable to write intel cache ${dbPath}: ${errorMessage(error)}`);
  } finally {
    if (db !== null) {
      try {
        db.close();
      } catch {
        // Ignore close failures after a completed or rolled-back write.
      }
    }
  }
}

function countRows(db: SqliteDatabase, table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get();
  const value = row?.["count"];
  return typeof value === "number" ? value : Number(value ?? 0);
}

function emptyStatus(): IntelStatus {
  return {
    initialized: false,
    schemaVersion: null,
    advisoryCount: 0,
    affectedEntryCount: 0,
    packageMetadataCount: 0,
    latestModifiedAt: null,
    sources: [],
  };
}

/** Reads cache status without creating or mutating the SQLite file. */
export function getIntelStatus(cacheDbPath: string): IntelStatus {
  if (cacheDbPath === ":memory:") {
    return emptyStatus();
  }
  const resolvedDbPath = path.resolve(cacheDbPath);
  if (!fs.existsSync(resolvedDbPath)) {
    return emptyStatus();
  }

  let db: SqliteDatabase | null = null;
  try {
    db = new DatabaseSync(resolvedDbPath, { readOnly: true });
    const version = readExistingSchemaVersion(db);
    if (version === null) {
      return emptyStatus();
    }
    assertSupportedSchemaVersion(version);

    const modifiedRows = db
      .prepare(
        `SELECT modified_at AS value FROM advisories
         UNION ALL
         SELECT modified_at AS value FROM package_metadata WHERE modified_at IS NOT NULL`,
      )
      .all();
    let latestModifiedAt: string | null = null;
    for (const row of modifiedRows) {
      const value = row["value"];
      if (typeof value === "string" && value.length > 0) {
        if (latestModifiedAt === null || compareText(value, latestModifiedAt) > 0) {
          latestModifiedAt = value;
        }
      }
    }

    const sourceRows = db
      .prepare(
        `SELECT source AS value FROM advisories
         UNION
         SELECT source AS value FROM package_metadata`,
      )
      .all();
    const sources = [
      ...new Set(
        sourceRows
          .map((row) => row["value"])
          .filter((value): value is string => typeof value === "string"),
      ),
    ].sort(compareText);

    return {
      initialized: true,
      schemaVersion: version,
      advisoryCount: countRows(db, "advisories"),
      affectedEntryCount: countRows(db, "advisory_affected"),
      packageMetadataCount: countRows(db, "package_metadata"),
      latestModifiedAt,
      sources,
    };
  } catch (error) {
    if (error instanceof IntelInputError) {
      throw error;
    }
    throw new IntelInputError(`Unable to read intel cache ${cacheDbPath}: ${errorMessage(error)}`);
  } finally {
    if (db !== null) {
      try {
        db.close();
      } catch {
        // Ignore close failures for read-only status queries.
      }
    }
  }
}

/** Opens an initialized cache read-only for query helpers. */
export function openReadOnlyIntelCache(dbPath: string): SqliteDatabase {
  if (dbPath === ":memory:") {
    throw new IntelInputError("Intel cache must be a file path for offline queries.");
  }
  const resolvedDbPath = path.resolve(dbPath);
  if (!fs.existsSync(resolvedDbPath)) {
    throw new IntelInputError(`Intel cache not found at ${dbPath}. Run "zsieve intel sync" first.`);
  }
  let db: SqliteDatabase | null = null;
  try {
    db = new DatabaseSync(resolvedDbPath, { readOnly: true });
    const version = readExistingSchemaVersion(db);
    if (version === null) {
      throw new IntelInputError(
        `Intel cache at ${dbPath} is not initialized. Run "zsieve intel sync" first.`,
      );
    }
    assertSupportedSchemaVersion(version);
    return db;
  } catch (error) {
    if (db !== null) {
      try {
        db.close();
      } catch {
        // Ignore close failures after a failed open.
      }
    }
    if (error instanceof IntelInputError) {
      throw error;
    }
    throw new IntelInputError(`Unable to open intel cache ${dbPath}: ${errorMessage(error)}`);
  }
}
