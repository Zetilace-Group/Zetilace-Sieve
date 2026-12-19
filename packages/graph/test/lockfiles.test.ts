import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildDependencyGraph,
  GraphInputError,
  UnsupportedLockfileError,
} from "@zetilace/sieve-graph";
import { describe, expect, it } from "vitest";

async function withTempRepo(
  files: Record<string, string>,
  run: (dir: string) => Promise<void> | void,
): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sieve-graph-"));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const absolutePath = path.join(dir, relativePath);
      await fs.mkdir(path.dirname(absolutePath), { recursive: true });
      await fs.writeFile(absolutePath, content, "utf8");
    }
    await run(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function expectInputError(
  run: () => unknown,
  expected: { type: typeof GraphInputError; code: string },
): void {
  let caught: unknown;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(expected.type);
  expect(caught).toBeInstanceOf(GraphInputError);
  expect((caught as GraphInputError).code).toBe(expected.code);
}

describe("workspace and manifest errors", () => {
  it("throws MISSING_MANIFEST when package.json is absent", async () => {
    await withTempRepo({}, (dir) => {
      expectInputError(() => buildDependencyGraph(dir), {
        type: GraphInputError,
        code: "MISSING_MANIFEST",
      });
    });
  });

  it("throws INVALID_MANIFEST for malformed package.json", async () => {
    await withTempRepo({ "package.json": "{ invalid" }, (dir) => {
      expectInputError(() => buildDependencyGraph(dir), {
        type: GraphInputError,
        code: "INVALID_MANIFEST",
      });
    });
  });

  it("throws INVALID_LOCKFILE for malformed package-lock.json", async () => {
    await withTempRepo(
      {
        "package.json": JSON.stringify({ name: "bad-lock", version: "0.1.0" }),
        "package-lock.json": "{ not json",
      },
      (dir) => {
        expectInputError(() => buildDependencyGraph(dir), {
          type: GraphInputError,
          code: "INVALID_LOCKFILE",
        });
      },
    );
  });
});

describe("lockfile detection edge cases", () => {
  it("returns lockfile none with LOCKFILE_MISSING and still links internal workspaces", async () => {
    await withTempRepo(
      {
        "package.json": JSON.stringify({
          name: "no-lock",
          private: true,
          workspaces: ["packages/*"],
          dependencies: {
            "@tmp/lib": "workspace:*",
            "left-pad": "^1.3.0",
          },
        }),
        "packages/lib/package.json": JSON.stringify({
          name: "@tmp/lib",
          version: "0.1.0",
        }),
      },
      (dir) => {
        const result = buildDependencyGraph(dir);
        expect(result.rootName).toBe("no-lock");
        expect(result.graph.lockfile).toBe("none");
        expect(result.diagnostics).toHaveLength(1);
        expect(result.diagnostics[0]).toMatchObject({
          code: "LOCKFILE_MISSING",
          severity: "warning",
        });
        expect(result.graph.nodes.map((node) => node.id)).toEqual([
          "@tmp/lib@workspace:packages/lib",
          "no-lock@workspace:.",
        ]);
        expect(result.graph.edges).toEqual([
          {
            from: "workspace:no-lock",
            to: "@tmp/lib@workspace:packages/lib",
            kind: "dependencies",
            range: "workspace:*",
          },
        ]);
        expect(result.graph.nodes[0]?.directInWorkspaces).toEqual(["no-lock"]);
      },
    );
  });

  it("rejects binary bun.lockb without a text bun.lock", async () => {
    await withTempRepo(
      {
        "package.json": JSON.stringify({ name: "legacy-bun", version: "0.1.0" }),
        "bun.lockb": "binary-data",
      },
      (dir) => {
        expectInputError(() => buildDependencyGraph(dir), {
          type: UnsupportedLockfileError,
          code: "UNSUPPORTED_LOCKFILE",
        });
      },
    );
  });

  it("selects pnpm-lock.yaml over package-lock.json deterministically", async () => {
    await withTempRepo(
      {
        "package.json": JSON.stringify({
          name: "priority",
          version: "0.1.0",
          dependencies: { foo: "^1.0.0" },
        }),
        "package-lock.json": JSON.stringify({
          lockfileVersion: 3,
          packages: {
            "": {},
            "node_modules/foo": { version: "9.9.9" },
          },
        }),
        "pnpm-lock.yaml": [
          "lockfileVersion: '9.0'",
          "importers:",
          "  .:",
          "    dependencies:",
          "      foo:",
          "        specifier: ^1.0.0",
          "        version: 1.0.0",
          "packages:",
          "  foo@1.0.0: {}",
          "snapshots:",
          "  foo@1.0.0: {}",
          "",
        ].join("\n"),
      },
      (dir) => {
        const result = buildDependencyGraph(dir);
        expect(result.graph.lockfile).toBe("pnpm");
        expect(result.graph.nodes.some((node) => node.id === "foo@1.0.0")).toBe(true);
        expect(result.graph.nodes.some((node) => node.id === "foo@9.9.9")).toBe(false);
      },
    );
  });
});

describe("npm parser variants", () => {
  it("parses legacy v1 dependency trees with a LOCKFILE_PARTIAL warning", async () => {
    await withTempRepo(
      {
        "package.json": JSON.stringify({
          name: "npm-v1",
          version: "0.1.0",
          dependencies: { a: "^1.0.0" },
        }),
        "package-lock.json": JSON.stringify({
          lockfileVersion: 1,
          dependencies: {
            a: { version: "1.0.0", requires: { b: "^2.0.0" } },
            b: { version: "2.0.0" },
          },
        }),
      },
      (dir) => {
        const result = buildDependencyGraph(dir);
        expect(result.graph.lockfile).toBe("npm");
        expect(result.diagnostics).toHaveLength(1);
        expect(result.diagnostics[0]).toMatchObject({
          code: "LOCKFILE_PARTIAL",
          severity: "warning",
          file: "package-lock.json",
        });
        expect(result.graph.nodes.map((node) => node.id)).toEqual([
          "a@1.0.0",
          "b@2.0.0",
          "npm-v1@workspace:.",
        ]);
        expect(result.graph.edges).toEqual([
          { from: "a@1.0.0", to: "b@2.0.0", kind: "transitive", range: "^2.0.0" },
          {
            from: "workspace:npm-v1",
            to: "a@1.0.0",
            kind: "dependencies",
            range: "^1.0.0",
          },
        ]);
      },
    );
  });

  it("discovers npm workspaces from an object manifest and resolves link entries", async () => {
    await withTempRepo(
      {
        "package.json": JSON.stringify({
          name: "mono",
          private: true,
          workspaces: { packages: ["packages/*"] },
          dependencies: { "left-pad": "^1.3.0" },
        }),
        "packages/a/package.json": JSON.stringify({
          name: "@mono/a",
          version: "0.1.0",
          dependencies: { "@mono/b": "workspace:*", "left-pad": "^1.3.0" },
        }),
        "packages/b/package.json": JSON.stringify({
          name: "@mono/b",
          version: "0.1.0",
        }),
        "package-lock.json": JSON.stringify({
          lockfileVersion: 3,
          packages: {
            "": { name: "mono", dependencies: { "left-pad": "^1.3.0" } },
            "node_modules/@mono/a": { resolved: "packages/a", link: true },
            "node_modules/@mono/b": { resolved: "packages/b", link: true },
            "node_modules/left-pad": { version: "1.3.0" },
            "packages/a": { version: "0.1.0" },
            "packages/b": { version: "0.1.0" },
          },
        }),
      },
      (dir) => {
        const result = buildDependencyGraph(dir);
        expect(
          result.graph.workspaces.map((workspace) => [workspace.name, workspace.path]),
        ).toEqual([
          ["@mono/a", "packages/a"],
          ["@mono/b", "packages/b"],
          ["mono", "."],
        ]);
        expect(result.graph.nodes.map((node) => node.id)).toEqual([
          "@mono/a@workspace:packages/a",
          "@mono/b@workspace:packages/b",
          "left-pad@1.3.0",
          "mono@workspace:.",
        ]);
        expect(result.graph.edges).toEqual([
          {
            from: "workspace:@mono/a",
            to: "@mono/b@workspace:packages/b",
            kind: "dependencies",
            range: "workspace:*",
          },
          {
            from: "workspace:@mono/a",
            to: "left-pad@1.3.0",
            kind: "dependencies",
            range: "^1.3.0",
          },
          {
            from: "workspace:mono",
            to: "left-pad@1.3.0",
            kind: "dependencies",
            range: "^1.3.0",
          },
        ]);
        expect(
          result.graph.nodes.find((node) => node.id === "@mono/b@workspace:packages/b"),
        ).toMatchObject({
          directInWorkspaces: ["@mono/a"],
          minDepth: 0,
        });
        expect(result.graph.nodes.find((node) => node.id === "left-pad@1.3.0")).toMatchObject({
          directInWorkspaces: ["@mono/a", "mono"],
          minDepth: 1,
        });
      },
    );
  });
});

describe("pnpm parser variants", () => {
  it("parses v6 leading-slash keys and optional-only dependency subtrees", async () => {
    await withTempRepo(
      {
        "package.json": JSON.stringify({
          name: "pnpm-v6",
          version: "0.1.0",
          dependencies: { foo: "^1.0.0" },
          optionalDependencies: { opt: "^1.0.0" },
        }),
        "pnpm-lock.yaml": [
          "lockfileVersion: '6.0'",
          "importers:",
          "  .:",
          "    dependencies:",
          "      foo:",
          "        specifier: ^1.0.0",
          "        version: 1.0.0",
          "    optionalDependencies:",
          "      opt:",
          "        specifier: ^1.0.0",
          "        version: 1.0.0",
          "packages:",
          "  /foo@1.0.0:",
          "    resolution: {integrity: sha512-foo}",
          "    dependencies:",
          "      bar: 2.0.0",
          "  /bar@2.0.0:",
          "    resolution: {integrity: sha512-bar}",
          "  /opt@1.0.0:",
          "    resolution: {integrity: sha512-opt}",
          "",
        ].join("\n"),
      },
      (dir) => {
        const result = buildDependencyGraph(dir);
        expect(result.graph.lockfile).toBe("pnpm");
        expect(result.diagnostics).toEqual([]);
        expect(result.graph.nodes.map((node) => node.id)).toEqual([
          "bar@2.0.0",
          "foo@1.0.0",
          "opt@1.0.0",
          "pnpm-v6@workspace:.",
        ]);
        expect(result.graph.nodes.find((node) => node.id === "bar@2.0.0")).toMatchObject({
          minDepth: 2,
          isDevOnly: false,
          isOptional: false,
        });
        expect(result.graph.nodes.find((node) => node.id === "opt@1.0.0")).toMatchObject({
          minDepth: 1,
          isDevOnly: false,
          isOptional: true,
          directInWorkspaces: ["pnpm-v6"],
        });
        expect(result.graph.edges).toEqual([
          { from: "foo@1.0.0", to: "bar@2.0.0", kind: "transitive", range: "2.0.0" },
          {
            from: "workspace:pnpm-v6",
            to: "foo@1.0.0",
            kind: "dependencies",
            range: "^1.0.0",
          },
          {
            from: "workspace:pnpm-v6",
            to: "opt@1.0.0",
            kind: "optionalDependencies",
            range: "^1.0.0",
          },
        ]);
      },
    );
  });

  it("merges multi-document pnpm lockfiles with auxiliary package-manager locks", async () => {
    await withTempRepo(
      {
        "package.json": JSON.stringify({
          name: "pnpm-multi-doc",
          version: "0.1.0",
          dependencies: { foo: "^1.0.0" },
        }),
        "pnpm-lock.yaml": [
          "---",
          "lockfileVersion: '9.0'",
          "importers:",
          "  .:",
          "    configDependencies:",
          "      pnpm:",
          "        specifier: 12.30.1",
          "        version: 12.30.1",
          "packages:",
          "  '@pnpm/exe.linux-x64@12.30.1': {}",
          "snapshots:",
          "  '@pnpm/exe.linux-x64@12.30.1': {}",
          "---",
          "lockfileVersion: '9.0'",
          "importers:",
          "  .:",
          "    dependencies:",
          "      foo:",
          "        specifier: ^1.0.0",
          "        version: 1.0.0",
          "packages:",
          "  foo@1.0.0: {}",
          "snapshots:",
          "  foo@1.0.0: {}",
          "",
        ].join("\n"),
      },
      (dir) => {
        const result = buildDependencyGraph(dir);
        expect(result.graph.lockfile).toBe("pnpm");
        expect(result.diagnostics).toEqual([]);
        expect(result.graph.nodes.map((node) => node.id)).toEqual([
          "foo@1.0.0",
          "pnpm-multi-doc@workspace:.",
        ]);
        expect(result.graph.edges).toEqual([
          {
            from: "workspace:pnpm-multi-doc",
            to: "foo@1.0.0",
            kind: "dependencies",
            range: "^1.0.0",
          },
        ]);
      },
    );
  });
});

describe("Yarn v1 parser", () => {
  it("parses classic yarn.lock blocks and descriptor keys", async () => {
    await withTempRepo(
      {
        "package.json": JSON.stringify({
          name: "yarn-classic",
          version: "0.1.0",
          dependencies: { a: "^1.0.0" },
        }),
        "yarn.lock": [
          "# yarn lockfile v1",
          "",
          '"a@^1.0.0":',
          '  version "1.0.0"',
          '  resolved "https://registry.yarnpkg.com/a/-/a-1.0.0.tgz#deadbeef"',
          "  integrity sha512-aaa",
          "  dependencies:",
          '    b "^2.0.0"',
          "",
          "b@^2.0.0:",
          '  version "2.0.0"',
          '  resolved "https://registry.yarnpkg.com/b/-/b-2.0.0.tgz#deadbeef"',
          "  integrity sha512-bbb",
          "",
        ].join("\n"),
      },
      (dir) => {
        const result = buildDependencyGraph(dir);
        expect(result.graph.lockfile).toBe("yarn-v1");
        expect(result.diagnostics).toEqual([]);
        expect(result.graph.nodes.map((node) => node.id)).toEqual([
          "a@1.0.0",
          "b@2.0.0",
          "yarn-classic@workspace:.",
        ]);
        expect(result.graph.edges).toEqual([
          { from: "a@1.0.0", to: "b@2.0.0", kind: "transitive", range: "^2.0.0" },
          {
            from: "workspace:yarn-classic",
            to: "a@1.0.0",
            kind: "dependencies",
            range: "^1.0.0",
          },
        ]);
        expect(result.graph.nodes.find((node) => node.id === "b@2.0.0")?.minDepth).toBe(2);
      },
    );
  });
});
