import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

import { afterAll, describe, expect, it, vi } from "vitest";

import {
  analyzeImpact,
  diffApiSurfaces,
  extractPackageApiSurface,
  ImpactInputError,
  type PackageApiSurface,
} from "../src/index.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const FIXTURE_ROOT = path.join(REPO_ROOT, "fixtures/impact-dts");
const TEMP_ROOT = fs.mkdtempSync(path.join(REPO_ROOT, ".tmp-impact-test-"));
const OFFLINE_ROOT = path.join(TEMP_ROOT, "offline-node-modules");

afterAll(() => {
  fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
});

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

function createTarball(targetPath: string, files: Record<string, string>): void {
  const blocks: Buffer[] = [];
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, "utf8");
    const header = Buffer.alloc(512, 0);
    header.write(name, 0, 100, "utf8");
    header.write("0000644\0", 100, 8, "utf8");
    header.write("0000000\0", 108, 8, "utf8");
    header.write("0000000\0", 116, 8, "utf8");
    header.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124, 12, "utf8");
    header.write("00000000000\0", 136, 12, "utf8");
    header.fill(0x20, 148, 156);
    header.write("0", 156, 1, "utf8");
    header.write("ustar\0", 257, 6, "utf8");
    header.write("00", 263, 2, "utf8");
    let checksum = 0;
    for (const byte of header) {
      checksum += byte;
    }
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "utf8");
    blocks.push(header, data);
    const padding = (512 - (data.length % 512)) % 512;
    if (padding > 0) {
      blocks.push(Buffer.alloc(padding, 0));
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, zlib.gzipSync(Buffer.concat(blocks)));
}

describe("extractPackageApiSurface", () => {
  it("extracts deterministic public symbols from package directories", async () => {
    const from = await extractPackageApiSurface(path.join(FIXTURE_ROOT, "from"));
    const to = await extractPackageApiSurface(path.join(FIXTURE_ROOT, "to"));

    expect(from.packageName).toBe("report-kit");
    expect(from.version).toBe("1.0.0");
    expect(to.version).toBe("2.0.0");
    expect(Object.keys(from.symbols)).toEqual([
      "ReportOptions",
      "Reporter",
      "Reporter.format",
      "Reporter.legacyFormat",
      "apiVersion",
      "createClient",
      "legacyExport",
      "unusedBreaking",
    ]);
    expect(Object.keys(to.symbols)).toEqual([
      "ReportOptions",
      "Reporter",
      "Reporter.format",
      "apiVersion",
      "createClient",
      "streamReport",
    ]);
    expect(from.symbols["createClient"]).toMatchObject({
      kind: "function",
      callSignatures: [
        {
          parameters: [
            { name: "host", type: "string", optional: false, rest: false },
            { name: "timeoutMs", type: "number", optional: true, rest: false },
          ],
          returnType: "string",
        },
      ],
    });
    expect(to.symbols["createClient"]?.callSignatures[0]?.parameters).toHaveLength(3);
    expect(from.symbols["ReportOptions"]?.kind).toBe("interface");

    expect(await extractPackageApiSurface(path.join(FIXTURE_ROOT, "from"))).toEqual(from);
    expect(JSON.stringify(from)).not.toContain(REPO_ROOT);
  });

  it("supports a single .d.ts file and offline version directories", async () => {
    const single = await extractPackageApiSurface(path.join(FIXTURE_ROOT, "from/index.d.ts"), {
      packageName: "report-kit",
    });
    expect(single.version).toBe("1.0.0");
    expect(single.symbols["legacyExport"]?.kind).toBe("function");

    writeFiles(OFFLINE_ROOT, {
      "node_modules/perk/package.json": { name: "perk", version: "2.4.0", types: "index.d.ts" },
      "node_modules/perk/index.d.ts": "export declare function ping(value: string): number;\n",
    });
    const offline = await extractPackageApiSurface("2.4.0", {
      packageName: "perk",
      searchDirs: [OFFLINE_ROOT],
    });
    expect(offline.version).toBe("2.4.0");
    expect(offline.symbols["ping"]?.kind).toBe("function");
  });

  it("extracts package surfaces from offline .tgz tarballs and rejects invalid inputs", async () => {
    const tarball = path.join(TEMP_ROOT, "tarballs", "tarball-kit-3.0.0.tgz");
    createTarball(tarball, {
      "package/package.json": JSON.stringify({
        name: "tarball-kit",
        version: "3.0.0",
        types: "index.d.ts",
      }),
      "package/index.d.ts": "export declare function unpacked(seed: string): string;\n",
    });

    const surface = await extractPackageApiSurface("3.0.0", {
      packageName: "tarball-kit",
      searchDirs: [path.join(TEMP_ROOT, "tarballs")],
    });
    expect(surface.version).toBe("3.0.0");
    expect(surface.packageName).toBe("tarball-kit");
    expect(surface.symbols["unpacked"]?.kind).toBe("function");

    await expect(
      extractPackageApiSurface(path.join(TEMP_ROOT, "missing-package-dir")),
    ).rejects.toBeInstanceOf(ImpactInputError);

    const unsupported = path.join(TEMP_ROOT, "notes.txt");
    writeFiles(TEMP_ROOT, { "notes.txt": "not a package\n" });
    await expect(extractPackageApiSurface(unsupported)).rejects.toBeInstanceOf(ImpactInputError);

    const corrupt = path.join(TEMP_ROOT, "corrupt-package.tgz");
    fs.writeFileSync(corrupt, "not gzip");
    await expect(extractPackageApiSurface(corrupt)).rejects.toBeInstanceOf(ImpactInputError);

    await expect(
      extractPackageApiSurface("9.9.9", { packageName: "perk", searchDirs: [OFFLINE_ROOT] }),
    ).rejects.toThrow(/offline/i);
  });
});

describe("diffApiSurfaces", () => {
  it("classifies removed, signature, type, and added changes deterministically", async () => {
    const from = await extractPackageApiSurface(path.join(FIXTURE_ROOT, "from"));
    const to = await extractPackageApiSurface(path.join(FIXTURE_ROOT, "to"));
    const changes = diffApiSurfaces(from, to);

    expect(changes).toEqual([
      { symbol: "ReportOptions", kind: "interface", changeKind: "TYPE_INCOMPATIBLE" },
      { symbol: "Reporter.legacyFormat", kind: "method", changeKind: "REMOVED" },
      { symbol: "createClient", kind: "function", changeKind: "SIGNATURE_CHANGED" },
      { symbol: "legacyExport", kind: "function", changeKind: "REMOVED" },
      { symbol: "streamReport", kind: "function", changeKind: "ADDED" },
      { symbol: "unusedBreaking", kind: "function", changeKind: "REMOVED" },
    ]);
    expect(diffApiSurfaces(from, from)).toEqual([]);
  });

  it("separates optionality changes from type-only changes and collapses class additions", () => {
    const base = (symbols: PackageApiSurface["symbols"]): PackageApiSurface => ({
      packageName: "demo",
      version: "1.0.0",
      symbols,
    });

    const signature = diffApiSurfaces(
      base({
        lookup: {
          kind: "function",
          shape: "",
          callSignatures: [
            {
              parameters: [{ name: "key", type: "string", optional: false, rest: false }],
              returnType: "string",
              typeParameters: [],
            },
          ],
        },
      }),
      base({
        lookup: {
          kind: "function",
          shape: "",
          callSignatures: [
            {
              parameters: [{ name: "key", type: "string", optional: true, rest: false }],
              returnType: "string",
              typeParameters: [],
            },
          ],
        },
      }),
    );
    expect(signature).toEqual([
      { symbol: "lookup", kind: "function", changeKind: "SIGNATURE_CHANGED" },
    ]);

    const typeOnly = diffApiSurfaces(
      base({
        lookup: {
          kind: "function",
          shape: "",
          callSignatures: [
            {
              parameters: [{ name: "key", type: "string", optional: false, rest: false }],
              returnType: "string",
              typeParameters: [],
            },
          ],
        },
      }),
      base({
        lookup: {
          kind: "function",
          shape: "",
          callSignatures: [
            {
              parameters: [{ name: "key", type: "number", optional: false, rest: false }],
              returnType: "string",
              typeParameters: [],
            },
          ],
        },
      }),
    );
    expect(typeOnly).toEqual([
      { symbol: "lookup", kind: "function", changeKind: "TYPE_INCOMPATIBLE" },
    ]);

    const classAdded = diffApiSurfaces(
      base({}),
      base({
        Cache: { kind: "class", shape: "", callSignatures: [] },
        "Cache.get": {
          kind: "method",
          shape: "",
          callSignatures: [{ parameters: [], returnType: "string", typeParameters: [] }],
        },
      }),
    );
    expect(classAdded).toEqual([{ symbol: "Cache", kind: "class", changeKind: "ADDED" }]);
  });
});

describe("analyzeImpact", () => {
  it("maps breaking changes to fixture application call sites", async () => {
    const result = await analyzeImpact({
      packageName: "report-kit",
      from: path.join(FIXTURE_ROOT, "from"),
      to: path.join(FIXTURE_ROOT, "to"),
      repoDir: path.join(FIXTURE_ROOT, "app"),
    });

    expect(result).toMatchObject({
      packageName: "report-kit",
      fromVersion: "1.0.0",
      toVersion: "2.0.0",
      fromSymbolCount: 8,
      toSymbolCount: 6,
      scannedSourceFiles: 1,
      impactedFiles: ["src/main.ts"],
    });
    expect(result.changes).toEqual([
      { symbol: "ReportOptions", kind: "interface", changeKind: "TYPE_INCOMPATIBLE" },
      { symbol: "Reporter.legacyFormat", kind: "method", changeKind: "REMOVED" },
      { symbol: "createClient", kind: "function", changeKind: "SIGNATURE_CHANGED" },
      { symbol: "legacyExport", kind: "function", changeKind: "REMOVED" },
      { symbol: "streamReport", kind: "function", changeKind: "ADDED" },
      { symbol: "unusedBreaking", kind: "function", changeKind: "REMOVED" },
    ]);

    const bySymbol = new Map(result.records.map((record) => [record.symbol, record]));
    expect(bySymbol.get("ReportOptions")?.affectedUsages).toEqual([
      { file: "src/main.ts", line: 6, column: 8 },
      { file: "src/main.ts", line: 9, column: 16 },
    ]);
    expect(bySymbol.get("createClient")?.affectedUsages).toEqual([
      { file: "src/main.ts", line: 3, column: 3 },
      { file: "src/main.ts", line: 11, column: 16 },
    ]);
    expect(bySymbol.get("legacyExport")?.affectedUsages).toEqual([
      { file: "src/main.ts", line: 4, column: 3 },
      { file: "src/main.ts", line: 13, column: 16 },
    ]);
    expect(bySymbol.get("Reporter.legacyFormat")?.affectedUsages).toEqual([
      { file: "src/main.ts", line: 14, column: 27 },
    ]);
    expect(bySymbol.get("streamReport")).toMatchObject({ changeKind: "ADDED", affectedUsages: [] });
    expect(bySymbol.get("unusedBreaking")).toMatchObject({
      changeKind: "REMOVED",
      affectedUsages: [],
    });
    expect(result.impactedCallSiteCount).toBe(7);
    expect(result.records.every((record) => record.packageName === "report-kit")).toBe(true);
    expect(JSON.stringify(result)).not.toContain(REPO_ROOT);
    expect(JSON.stringify(result)).not.toContain(TEMP_ROOT);

    const repeated = await analyzeImpact({
      packageName: "report-kit",
      from: path.join(FIXTURE_ROOT, "from"),
      to: path.join(FIXTURE_ROOT, "to"),
      repoDir: path.join(FIXTURE_ROOT, "app"),
    });
    expect(JSON.stringify(repeated)).toBe(JSON.stringify(result));
  });

  it("handles relative imports, require/destructuring, namespace usage, and added exports", async () => {
    const repo = path.join(TEMP_ROOT, "usage-repo");
    writeFiles(repo, {
      "package.json": { name: "usage-repo", private: true },
      "tsconfig.json": {
        compilerOptions: { module: "ESNext", moduleResolution: "Bundler", target: "ES2022" },
      },
      "src/entry.ts": [
        'import * as ns from "report-kit";',
        'import legacyDefault from "report-kit";',
        'const { createClient: makeClient } = require("report-kit");',
        'import { renamedLegacy } from "./helper";',
        "const options = ns.createClient;",
        'const output = makeClient("host");',
        "ns.legacyExport(output);",
        "renamedLegacy(output);",
        "legacyDefault();",
        "console.log(options, output);",
        "",
      ].join("\n"),
      "src/helper.ts": ['export { legacyExport as renamedLegacy } from "report-kit";', ""].join(
        "\n",
      ),
    });

    const result = await analyzeImpact({
      packageName: "report-kit",
      from: path.join(FIXTURE_ROOT, "from"),
      to: path.join(FIXTURE_ROOT, "to"),
      repoDir: repo,
    });
    expect(result.scannedSourceFiles).toBe(2);
    expect(result.impactedFiles).toEqual(["src/entry.ts", "src/helper.ts"]);
    const removedLegacy = result.records.find((record) => record.symbol === "legacyExport");
    expect(removedLegacy?.affectedUsages).toEqual(
      expect.arrayContaining([
        { file: "src/entry.ts", line: 7, column: 4 },
        { file: "src/helper.ts", line: 1, column: 10 },
      ]),
    );
    const changedClient = result.records.find((record) => record.symbol === "createClient");
    expect(changedClient?.affectedUsages).toEqual(
      expect.arrayContaining([
        { file: "src/entry.ts", line: 3, column: 9 },
        { file: "src/entry.ts", line: 5, column: 20 },
        { file: "src/entry.ts", line: 6, column: 16 },
      ]),
    );
    const added = result.records.find((record) => record.symbol === "streamReport");
    expect(added?.affectedUsages).toEqual([]);
  });

  it("rejects missing repositories and unresolved package inputs", async () => {
    await expect(
      analyzeImpact({
        packageName: "report-kit",
        from: path.join(FIXTURE_ROOT, "from"),
        to: path.join(FIXTURE_ROOT, "to"),
        repoDir: path.join(TEMP_ROOT, "does-not-exist"),
      }),
    ).rejects.toBeInstanceOf(ImpactInputError);

    await expect(
      analyzeImpact({
        packageName: "report-kit",
        from: "0.0.0",
        to: path.join(FIXTURE_ROOT, "to"),
        repoDir: path.join(FIXTURE_ROOT, "app"),
        searchDirs: [TEMP_ROOT],
      }),
    ).rejects.toBeInstanceOf(ImpactInputError);
  });
});
