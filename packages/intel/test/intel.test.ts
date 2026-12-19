import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { buildDependencyGraph, type DependencyNode } from "@zetilace/sieve-graph";
import { afterAll, describe, expect, it } from "vitest";

import {
  getIntelStatus,
  getPackageMetadata,
  IntelInputError,
  importOsvSnapshot,
  matchGraphVulnerabilities,
  matchVulnerableNodes,
  queryPackageAdvisories,
  resolveIntelCacheDbPath,
} from "../src/index.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const OSV_FIXTURE = path.join(REPO_ROOT, "fixtures/osv-sample");
const NODE_BASIC_FIXTURE = path.join(REPO_ROOT, "fixtures/node-basic");

const tempDirs: string[] = [];

function makeTempDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(REPO_ROOT, `.tmp-intel-${label}-`));
  tempDirs.push(dir);
  return dir;
}

function makeNode(overrides: Partial<DependencyNode> & Pick<DependencyNode, "name" | "version">) {
  const id = overrides.id ?? `${overrides.name}@${overrides.version}`;
  return {
    id,
    name: overrides.name,
    version: overrides.version,
    isInternal: overrides.isInternal ?? false,
    isDevOnly: overrides.isDevOnly ?? false,
    isOptional: overrides.isOptional ?? false,
    directInWorkspaces: overrides.directInWorkspaces ?? ["fixture"],
    minDepth: overrides.minDepth ?? 2,
  } satisfies DependencyNode;
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("sieve intel SQLite cache", () => {
  it("imports the deterministic OSV fixture into a local cache and reports status", async () => {
    const dbPath = resolveIntelCacheDbPath(makeTempDir("import"));
    expect(getIntelStatus(dbPath)).toEqual({
      initialized: false,
      schemaVersion: null,
      advisoryCount: 0,
      affectedEntryCount: 0,
      packageMetadataCount: 0,
      latestModifiedAt: null,
      sources: [],
    });

    const result = await importOsvSnapshot(OSV_FIXTURE, dbPath);
    expect(result).toEqual({
      filesScanned: 3,
      advisoriesImported: 5,
      affectedEntriesImported: 5,
      packageMetadataImported: 3,
      skippedAdvisories: 1,
      skippedPackageMetadata: 1,
    });
    expect(fs.existsSync(dbPath)).toBe(true);

    const expectedStatus = {
      initialized: true,
      schemaVersion: 1,
      advisoryCount: 5,
      affectedEntryCount: 5,
      packageMetadataCount: 3,
      latestModifiedAt: "2026-01-19T00:00:00Z",
      sources: ["advisories.json", "extra-advisory.json", "packages.json"],
    };
    expect(getIntelStatus(dbPath)).toEqual(expectedStatus);

    const secondImport = await importOsvSnapshot(OSV_FIXTURE, dbPath);
    expect(secondImport).toEqual(result);
    expect(getIntelStatus(dbPath)).toEqual(expectedStatus);
  });

  it("matches vulnerable versions and ignores fixed versions and skipped ecosystems", async () => {
    const dbPath = resolveIntelCacheDbPath(makeTempDir("query"));
    await importOsvSnapshot(OSV_FIXTURE, dbPath);

    const lodashFixed = queryPackageAdvisories(dbPath, "lodash", "4.17.21");
    expect(lodashFixed).toEqual([]);
    const lodashVulnerable = queryPackageAdvisories(dbPath, "lodash", "4.17.20");
    expect(lodashVulnerable).toHaveLength(1);
    expect(lodashVulnerable[0]).toMatchObject({
      advisoryId: "OSV-SAMPLE-0001",
      packageName: "lodash",
      version: "4.17.20",
      summary: "Prototype pollution in sample lodash helper",
      aliases: ["CVE-SAMPLE-0001"],
      severityLabel: "MODERATE",
      fixedVersion: "4.17.21",
      fixedVersions: ["4.17.21"],
      affectedSymbols: ["template"],
      imports: ["lodash/merge", "lodash/template"],
      modifiedAt: "2026-01-15T00:00:00Z",
      source: "advisories.json",
    });
    expect(lodashVulnerable[0]?.severity).toEqual([
      { type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:L/A:N" },
    ]);

    expect(queryPackageAdvisories(dbPath, "debug", "2.6.9").map((item) => item.advisoryId)).toEqual(
      ["OSV-SAMPLE-0002"],
    );
    expect(queryPackageAdvisories(dbPath, "debug", "4.4.3")).toEqual([]);
    expect(queryPackageAdvisories(dbPath, "debug", "2.6.10")).toEqual([]);

    const msMatch = queryPackageAdvisories(dbPath, "ms", "2.0.0");
    expect(msMatch.map((item) => item.advisoryId)).toEqual(["OSV-SAMPLE-0003"]);
    expect(msMatch[0]?.affectedSymbols).toEqual(["parse"]);
    expect(queryPackageAdvisories(dbPath, "ms", "2.1.3")).toEqual([]);

    expect(
      queryPackageAdvisories(dbPath, "finalhandler", "1.3.2").map((item) => item.advisoryId),
    ).toEqual(["OSV-SAMPLE-0005"]);
    expect(queryPackageAdvisories(dbPath, "finalhandler", "1.3.3")).toEqual([]);
    expect(
      queryPackageAdvisories(dbPath, "finalhandler", "1.1.0").map((item) => item.advisoryId),
    ).toEqual(["OSV-SAMPLE-0005"]);

    expect(
      queryPackageAdvisories(dbPath, "es5-ext", "0.10.62").map((item) => item.advisoryId),
    ).toEqual(["OSV-SAMPLE-0006"]);
    expect(queryPackageAdvisories(dbPath, "es5-ext", "0.10.64")).toEqual([]);
    expect(queryPackageAdvisories(dbPath, "flask", "1.0.0")).toEqual([]);
    expect(queryPackageAdvisories(dbPath, "unknown-package", "1.0.0")).toEqual([]);
  });

  it("matches DependencyNode graphs through duplicate versions and skips internal nodes", async () => {
    const dbPath = resolveIntelCacheDbPath(makeTempDir("graph"));
    await importOsvSnapshot(OSV_FIXTURE, dbPath);

    const graph = buildDependencyGraph(NODE_BASIC_FIXTURE).graph;
    const graphMatches = matchGraphVulnerabilities(dbPath, graph);
    expect(graphMatches.map((match) => `${match.nodeId} -> ${match.advisoryId}`)).toEqual([
      "debug@2.6.9 -> OSV-SAMPLE-0002",
      "ms@2.0.0 -> OSV-SAMPLE-0003",
      "finalhandler@1.3.2 -> OSV-SAMPLE-0005",
    ]);

    const nodeMatches = matchVulnerableNodes(dbPath, [
      makeNode({ name: "lodash", version: "4.17.20" }),
      makeNode({ name: "lodash", version: "4.17.21" }),
      makeNode({
        id: "lodash@workspace:packages/fake",
        name: "lodash",
        version: "4.17.20",
        isInternal: true,
      }),
      makeNode({ name: "debug", version: "workspace:*" }),
    ]);
    expect(nodeMatches.map((match) => `${match.nodeId} -> ${match.advisoryId}`)).toEqual([
      "lodash@4.17.20 -> OSV-SAMPLE-0001",
    ]);
  });

  it("returns normalized package metadata with version-specific fallback", async () => {
    const dbPath = resolveIntelCacheDbPath(makeTempDir("metadata"));
    await importOsvSnapshot(OSV_FIXTURE, dbPath);

    expect(getPackageMetadata(dbPath, "es5-ext")).toEqual({
      packageName: "es5-ext",
      version: null,
      license: "ISC",
      deprecated: true,
      deprecatedMessage: "This package is no longer maintained.",
      modifiedAt: "2026-01-10T00:00:00Z",
      source: "packages.json",
    });
    expect(getPackageMetadata(dbPath, "debug", "4.4.3")).toMatchObject({
      packageName: "debug",
      version: "4.4.3",
      license: "MIT",
      deprecated: false,
      deprecatedMessage: null,
    });
    expect(getPackageMetadata(dbPath, "debug", "4.4.4")).toBeNull();
    expect(getPackageMetadata(dbPath, "ms")).toMatchObject({
      version: null,
      license: "MIT",
      deprecated: true,
      deprecatedMessage: "Use ms@2.1.3",
    });
    expect(getPackageMetadata(dbPath, "ms", "2.1.3")).toMatchObject({
      version: null,
      license: "MIT",
      deprecated: true,
    });
    expect(getPackageMetadata(dbPath, "missing-package")).toBeNull();
  });

  it("keeps working offline after the snapshot source directory is removed", async () => {
    const snapshotDir = makeTempDir("source");
    const copiedSnapshot = path.join(snapshotDir, "osv");
    fs.cpSync(OSV_FIXTURE, copiedSnapshot, { recursive: true });
    const dbPath = resolveIntelCacheDbPath(makeTempDir("offline"));
    await importOsvSnapshot(copiedSnapshot, dbPath);
    fs.rmSync(snapshotDir, { recursive: true, force: true });

    const status = getIntelStatus(dbPath);
    expect(status.initialized).toBe(true);
    expect(status.sources).toEqual(["advisories.json", "extra-advisory.json", "packages.json"]);
    for (const source of status.sources) {
      expect(source).not.toContain(snapshotDir);
      expect(path.isAbsolute(source)).toBe(false);
    }
    expect(queryPackageAdvisories(dbPath, "debug", "2.6.9")).toHaveLength(1);
    expect(getPackageMetadata(dbPath, "es5-ext")?.deprecated).toBe(true);
  });

  it("supports single-file and JSONL snapshots", async () => {
    const singleFileDb = resolveIntelCacheDbPath(makeTempDir("single-file"));
    const singleResult = await importOsvSnapshot(
      path.join(OSV_FIXTURE, "extra-advisory.json"),
      singleFileDb,
    );
    expect(singleResult).toEqual({
      filesScanned: 1,
      advisoriesImported: 1,
      affectedEntriesImported: 1,
      packageMetadataImported: 0,
      skippedAdvisories: 0,
      skippedPackageMetadata: 0,
    });
    const singleMatch = queryPackageAdvisories(singleFileDb, "es5-ext", "0.10.62");
    expect(singleMatch[0]?.source).toBe("extra-advisory.json");

    const jsonlDir = makeTempDir("jsonl");
    const jsonlPath = path.join(jsonlDir, "sample.jsonl");
    const advisory = {
      schema_version: "1.6.0",
      id: "OSV-TEST-JSONL",
      modified: "2026-02-01T00:00:00Z",
      summary: "JSONL demo advisory",
      affected: [
        {
          package: { ecosystem: "npm", name: "demo-lib" },
          ranges: [{ type: "SEMVER", events: [{ introduced: "1.0.0" }, { fixed: "1.2.0" }] }],
        },
      ],
    };
    const metadata = {
      name: "demo-lib",
      license: "Apache-2.0",
      deprecated: false,
    };
    fs.writeFileSync(jsonlPath, `${JSON.stringify(advisory)}\n${JSON.stringify(metadata)}\n`);
    const jsonlDb = resolveIntelCacheDbPath(makeTempDir("jsonl-cache"));
    const jsonlResult = await importOsvSnapshot(jsonlPath, jsonlDb);
    expect(jsonlResult).toEqual({
      filesScanned: 1,
      advisoriesImported: 1,
      affectedEntriesImported: 1,
      packageMetadataImported: 1,
      skippedAdvisories: 0,
      skippedPackageMetadata: 0,
    });
    expect(queryPackageAdvisories(jsonlDb, "demo-lib", "1.1.0")[0]?.source).toBe("sample.jsonl");
    expect(queryPackageAdvisories(jsonlDb, "demo-lib", "1.2.0")).toEqual([]);
    expect(getPackageMetadata(jsonlDb, "demo-lib")).toMatchObject({
      license: "Apache-2.0",
      deprecated: false,
    });
  });

  it("reports actionable input and cache errors without network access", async () => {
    const dbPath = resolveIntelCacheDbPath(makeTempDir("errors"));
    expect(() => queryPackageAdvisories(dbPath, "debug", "2.6.9")).toThrow(IntelInputError);
    expect(() => queryPackageAdvisories(dbPath, "debug", "2.6.9")).toThrow(/Intel cache not found/);

    await expect(
      importOsvSnapshot(path.join(makeTempDir("missing-source"), "missing"), dbPath),
    ).rejects.toThrow(/Unable to read OSV snapshot/);

    const malformedDir = makeTempDir("malformed");
    const malformedFile = path.join(malformedDir, "broken.json");
    fs.writeFileSync(malformedFile, "{ not valid json");
    await expect(importOsvSnapshot(malformedFile, dbPath)).rejects.toThrow(
      /Invalid OSV snapshot JSON/,
    );

    const unsupportedDir = makeTempDir("unsupported");
    const unsupportedFile = path.join(unsupportedDir, "unknown.json");
    fs.writeFileSync(unsupportedFile, JSON.stringify([{ foo: "bar" }]));
    await expect(importOsvSnapshot(unsupportedDir, dbPath)).rejects.toThrow(
      /Unsupported snapshot record/,
    );

    const emptyDir = makeTempDir("empty");
    await expect(importOsvSnapshot(emptyDir, dbPath)).rejects.toThrow(
      /No OSV JSON snapshot files found/,
    );

    const incompatibleDbPath = resolveIntelCacheDbPath(makeTempDir("incompatible"));
    const incompatible = new DatabaseSync(incompatibleDbPath);
    incompatible.exec(
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);" +
        "INSERT INTO meta (key, value) VALUES ('schema_version', '999');",
    );
    incompatible.close();
    expect(() => getIntelStatus(incompatibleDbPath)).toThrow(
      /Unsupported intel cache schema version 999/,
    );
    expect(() => queryPackageAdvisories(incompatibleDbPath, "debug", "2.6.9")).toThrow(
      /Unsupported intel cache schema version 999/,
    );
    await expect(importOsvSnapshot(OSV_FIXTURE, incompatibleDbPath)).rejects.toThrow(
      /Unsupported intel cache schema version 999/,
    );
  });
});
