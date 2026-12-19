import fs from "node:fs";
import path from "node:path";

import { buildDependencyGraph, type ReachabilityProof } from "@zetilace/sieve-graph";
import { importOsvSnapshot } from "@zetilace/sieve-intel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { analyzeReachability } from "../src/index.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const FIXTURE_ROOT = path.join(REPO_ROOT, "fixtures/reachability-app");
const TEMP_ROOT = fs.mkdtempSync(path.join(REPO_ROOT, ".tmp-reachability-test-"));

function writeFiles(root: string, files: Record<string, string | object>): void {
  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(
      absolutePath,
      typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`,
      "utf8",
    );
  }
}

function proofFor(proofs: readonly ReachabilityProof[], advisoryId: string): ReachabilityProof {
  const proof = proofs.find((candidate) => candidate.advisoryId === advisoryId);
  if (proof === undefined) {
    throw new Error(`Missing proof for ${advisoryId}`);
  }
  return proof;
}

describe("analyzeReachability", () => {
  const fixtureCache = path.join(TEMP_ROOT, "fixture-cache", "intel.sqlite");
  const fixtureGraph = buildDependencyGraph(FIXTURE_ROOT).graph;
  let fixtureResult: Awaited<ReturnType<typeof analyzeReachability>>;

  beforeAll(async () => {
    await importOsvSnapshot(path.join(FIXTURE_ROOT, "osv-snapshot"), fixtureCache);
    fixtureResult = await analyzeReachability(FIXTURE_ROOT, fixtureGraph, {
      cacheDbPath: fixtureCache,
    });
  });

  afterAll(() => {
    fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
  });

  it("emits expected boundary-aware proofs for the reachability-app fixture", () => {
    expect(fixtureResult.analyzedWorkspaces).toEqual(["reachability-app-fixture"]);
    expect(fixtureResult.matchedAdvisories).toBe(5);
    expect(fixtureResult.proofs.map((proof) => proof.advisoryId)).toEqual([
      "OSV-REACH-0001",
      "OSV-REACH-0002",
      "OSV-REACH-0003",
      "OSV-REACH-0004",
      "OSV-REACH-0005",
    ]);

    const direct = proofFor(fixtureResult.proofs, "OSV-REACH-0001");
    expect(direct).toMatchObject({
      packageName: "vuln-direct",
      affectedVersion: "1.0.0",
      vulnerableSymbols: ["renderTemplate"],
      status: "REACHABLE",
      entryPoint: "app/page.tsx",
      boundary: "server",
      callChain: [
        { file: "app/page.tsx", line: 5, symbol: "renderTemplate" },
        { file: "stubs/vuln-direct/index.ts", line: 1, symbol: "renderTemplate" },
      ],
    });
    expect(direct.reason).toContain("app/page.tsx");

    const transitive = proofFor(fixtureResult.proofs, "OSV-REACH-0002");
    expect(transitive).toMatchObject({
      packageName: "deep-vuln",
      affectedVersion: "2.0.0",
      vulnerableSymbols: ["riskyFormat"],
      status: "REACHABLE",
      entryPoint: "app/page.tsx",
      boundary: "client",
      callChain: [
        { file: "app/page.tsx", line: 9, symbol: "ClientPanel" },
        { file: "app/client-panel.tsx", line: 6, symbol: "formatReport" },
        { file: "stubs/safe-wrapper/index.ts", line: 4, symbol: "riskyFormat" },
        { file: "stubs/deep-vuln/index.ts", line: 1, symbol: "riskyFormat" },
      ],
    });

    const unused = proofFor(fixtureResult.proofs, "OSV-REACH-0003");
    expect(unused).toMatchObject({
      packageName: "unused-vuln",
      affectedVersion: "3.0.0",
      vulnerableSymbols: ["explode"],
      status: "UNREACHABLE",
      callChain: [],
    });
    expect(unused.entryPoint).toBeUndefined();
    expect(unused.boundary).toBeUndefined();
    expect(unused.reason).toContain("explode");

    const serverOnly = proofFor(fixtureResult.proofs, "OSV-REACH-0004");
    expect(serverOnly).toMatchObject({
      packageName: "server-vault",
      affectedVersion: "2.0.0",
      vulnerableSymbols: ["readSecret"],
      status: "REACHABLE",
      entryPoint: "app/api/admin/route.ts",
      boundary: "server",
      callChain: [
        { file: "app/api/admin/route.ts", line: 5, symbol: "readSecret" },
        { file: "stubs/server-vault/index.ts", line: 1, symbol: "readSecret" },
      ],
    });

    const dynamic = proofFor(fixtureResult.proofs, "OSV-REACH-0005");
    expect(dynamic).toMatchObject({
      packageName: "dyn-vuln",
      affectedVersion: "4.0.0",
      vulnerableSymbols: ["runDynamic"],
      status: "INDETERMINATE",
      entryPoint: "app/api/trigger/route.ts",
      boundary: "server",
      callChain: [{ file: "app/api/trigger/route.ts", line: 6, symbol: "handlers[action]" }],
    });
    expect(dynamic.reason).toContain("Dynamic dispatch");
    expect(dynamic.reason).toContain("runDynamic");

    const serialized = JSON.stringify(fixtureResult);
    expect(serialized).not.toContain(FIXTURE_ROOT);
    expect(serialized).not.toContain(TEMP_ROOT);
  });

  it("is deterministic across repeated runs", async () => {
    const second = await analyzeReachability(FIXTURE_ROOT, fixtureGraph, {
      cacheDbPath: fixtureCache,
    });
    expect(second).toEqual(fixtureResult);
    expect(JSON.stringify(second)).toBe(JSON.stringify(fixtureResult));
  });

  it("never marks symbol-less advisories UNREACHABLE and reports import-only proofs accurately", async () => {
    const root = path.join(TEMP_ROOT, "symbol-less-app");
    writeFiles(root, {
      "package.json": {
        name: "symbol-less-app",
        version: "1.0.0",
        dependencies: {
          "import-only": "1.0.0",
          "weak-lib": "1.0.0",
        },
      },
      "package-lock.json": {
        name: "symbol-less-app",
        version: "1.0.0",
        lockfileVersion: 3,
        requires: true,
        packages: {
          "": {
            name: "symbol-less-app",
            version: "1.0.0",
            dependencies: {
              "import-only": "1.0.0",
              "weak-lib": "1.0.0",
            },
          },
          "node_modules/import-only": { version: "1.0.0" },
          "node_modules/weak-lib": { version: "1.0.0" },
        },
      },
      "tsconfig.json": {
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "Bundler",
          strict: true,
          paths: {
            "import-only": ["./stubs/import-only/index.ts"],
            "weak-lib": ["./stubs/weak-lib/index.ts"],
          },
        },
        include: ["index.ts", "stubs"],
      },
      "index.ts": [
        'import { touch } from "weak-lib";',
        'import { dangerousFn, safeFn } from "import-only";',
        "",
        "export function boot(): void {",
        "  touch();",
        "  safeFn();",
        "  void dangerousFn;",
        "}",
        "",
      ].join("\n"),
      "stubs/weak-lib/index.ts": "export function touch(): void {}\n",
      "stubs/import-only/index.ts": [
        "export function safeFn(): void {}",
        "export function dangerousFn(): void {}",
        "",
      ].join("\n"),
      "snapshot/advisories.json": [
        {
          schema_version: "1.6.0",
          id: "OSV-SYMBOL-LESS",
          modified: "2026-03-01T00:00:00Z",
          affected: [
            {
              package: { ecosystem: "npm", name: "weak-lib" },
              ranges: [
                {
                  type: "SEMVER",
                  events: [{ introduced: "1.0.0" }, { fixed: "1.0.1" }],
                },
              ],
            },
          ],
        },
        {
          schema_version: "1.6.0",
          id: "OSV-IMPORT-ONLY",
          modified: "2026-03-02T00:00:00Z",
          affected: [
            {
              package: { ecosystem: "npm", name: "import-only" },
              ranges: [
                {
                  type: "SEMVER",
                  events: [{ introduced: "1.0.0" }, { fixed: "1.0.1" }],
                },
              ],
              ecosystem_specific: { symbols: ["dangerousFn"] },
            },
          ],
        },
      ],
    });

    const cache = path.join(TEMP_ROOT, "symbol-less-cache", "intel.sqlite");
    await importOsvSnapshot(path.join(root, "snapshot"), cache);
    const graph = buildDependencyGraph(root).graph;
    const result = await analyzeReachability(root, graph, { cacheDbPath: cache });

    expect(result.analyzedWorkspaces).toEqual(["symbol-less-app"]);
    expect(result.matchedAdvisories).toBe(2);

    const symbolLess = proofFor(result.proofs, "OSV-SYMBOL-LESS");
    expect(symbolLess.status).toBe("INDETERMINATE");
    expect(symbolLess.callChain).toEqual([]);
    expect(symbolLess.reason).toContain("no affected symbol metadata");

    const importOnly = proofFor(result.proofs, "OSV-IMPORT-ONLY");
    expect(importOnly).toMatchObject({
      status: "UNREACHABLE",
      vulnerableSymbols: ["dangerousFn"],
      callChain: [],
    });
    expect(importOnly.reason).toContain("imported from index.ts");
    expect(importOnly.reason).toContain("dangerousFn");
  });

  it("builds a scoped program only for workspaces with matching advisories", async () => {
    const root = path.join(TEMP_ROOT, "reach-mono");
    writeFiles(root, {
      "package.json": { name: "reach-mono", version: "1.0.0", private: true },
      "pnpm-workspace.yaml": "packages:\n  - apps/*\n",
      "apps/a/package.json": {
        name: "@test/a",
        version: "1.0.0",
        dependencies: { "vuln-direct": "1.0.0" },
      },
      "apps/a/tsconfig.json": {
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "Bundler",
          strict: true,
          paths: { "vuln-direct": ["./stubs/vuln-direct/index.ts"] },
        },
        include: ["index.ts", "stubs"],
      },
      "apps/a/index.ts": [
        'import { renderTemplate } from "vuln-direct";',
        "",
        "export function render(): string {",
        '  return renderTemplate("mono");',
        "}",
        "",
      ].join("\n"),
      "apps/a/stubs/vuln-direct/index.ts":
        "export function renderTemplate(value: string): string { return value; }\n",
      "apps/b/package.json": {
        name: "@test/b",
        version: "1.0.0",
        dependencies: {},
      },
      "pnpm-lock.yaml": [
        "lockfileVersion: '9.0'",
        "",
        "importers:",
        "",
        "  .: {}",
        "",
        "  apps/a:",
        "    dependencies:",
        "      vuln-direct:",
        "        specifier: 1.0.0",
        "        version: 1.0.0",
        "",
        "  apps/b: {}",
        "",
        "packages:",
        "",
        "  vuln-direct@1.0.0:",
        "    resolution: {integrity: sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==}",
        "",
        "snapshots:",
        "",
        "  vuln-direct@1.0.0: {}",
        "",
      ].join("\n"),
    });

    const cache = path.join(TEMP_ROOT, "mono-cache", "intel.sqlite");
    await importOsvSnapshot(path.join(FIXTURE_ROOT, "osv-snapshot"), cache);
    const graph = buildDependencyGraph(root).graph;
    const result = await analyzeReachability(root, graph, { cacheDbPath: cache });

    expect(result.analyzedWorkspaces).toEqual(["@test/a"]);
    expect(result.matchedAdvisories).toBe(1);
    expect(result.proofs).toHaveLength(1);
    expect(result.proofs[0]).toMatchObject({
      advisoryId: "OSV-REACH-0001",
      status: "REACHABLE",
      entryPoint: "apps/a/index.ts",
      callChain: [
        { file: "apps/a/index.ts", line: 4, symbol: "renderTemplate" },
        { file: "apps/a/stubs/vuln-direct/index.ts", line: 1, symbol: "renderTemplate" },
      ],
    });
  });

  it("returns an empty result without matching advisories and rejects missing caches", async () => {
    const root = path.join(TEMP_ROOT, "no-match-app");
    writeFiles(root, {
      "package.json": {
        name: "no-match-app",
        version: "1.0.0",
        dependencies: { "left-pad": "1.0.0" },
      },
      "package-lock.json": {
        name: "no-match-app",
        version: "1.0.0",
        lockfileVersion: 3,
        requires: true,
        packages: {
          "": {
            name: "no-match-app",
            version: "1.0.0",
            dependencies: { "left-pad": "1.0.0" },
          },
          "node_modules/left-pad": { version: "1.0.0" },
        },
      },
      "index.ts": "export const value = 1;\n",
    });
    const graph = buildDependencyGraph(root).graph;
    const noMatches = await analyzeReachability(root, graph, { cacheDbPath: fixtureCache });
    expect(noMatches).toEqual({
      proofs: [],
      analyzedWorkspaces: [],
      matchedAdvisories: 0,
    });

    await expect(
      analyzeReachability(FIXTURE_ROOT, fixtureGraph, {
        cacheDbPath: path.join(TEMP_ROOT, "missing-cache", "intel.sqlite"),
      }),
    ).rejects.toThrow(/Intel cache not found/);
  });
});
