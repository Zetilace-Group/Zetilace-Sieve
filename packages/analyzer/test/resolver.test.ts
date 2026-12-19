import path from "node:path";
import {
  createModuleResolver,
  isNodeBuiltin,
  packageNameFromSpecifier,
} from "@zetilace/sieve-analyzer";
import { buildDependencyGraph } from "@zetilace/sieve-graph";
import { describe, expect, it } from "vitest";

import { fixtureDir, withTempRepo } from "./helpers.js";

describe("specifier helpers", () => {
  it("normalizes scoped, unscoped, subpath, alias, and builtin specifiers", () => {
    expect(packageNameFromSpecifier("@scope/pkg/sub/path")).toBe("@scope/pkg");
    expect(packageNameFromSpecifier("lodash/debounce")).toBe("lodash");
    expect(packageNameFromSpecifier("react")).toBe("react");
    expect(packageNameFromSpecifier("@/lib/format")).toBeUndefined();
    expect(packageNameFromSpecifier("~/lib/format")).toBeUndefined();
    expect(packageNameFromSpecifier("#internal")).toBeUndefined();
    expect(packageNameFromSpecifier("./local")).toBeUndefined();
    expect(packageNameFromSpecifier("../local")).toBeUndefined();
    expect(packageNameFromSpecifier("/absolute")).toBeUndefined();
    expect(packageNameFromSpecifier("node:fs")).toBeUndefined();

    expect(isNodeBuiltin("node:fs")).toBe(true);
    expect(isNodeBuiltin("fs")).toBe(true);
    expect(isNodeBuiltin("fs/promises")).toBe(true);
    expect(isNodeBuiltin("path")).toBe(true);
    expect(isNodeBuiltin("react")).toBe(false);
    expect(isNodeBuiltin("fs-extra")).toBe(false);
  });
});

describe("createModuleResolver", () => {
  it("resolves tsconfig aliases, relative files, assets, and externals in react-vite", () => {
    const rootDir = fixtureDir("react-vite");
    const { graph } = buildDependencyGraph(rootDir);
    const resolver = createModuleResolver({ rootDir, workspaces: graph.workspaces });

    expect(resolver.resolve("src/App.tsx", "@/lib/format")).toEqual({
      specifier: "@/lib/format",
      kind: "local",
      resolvedPath: "src/lib/format.ts",
    });
    expect(resolver.resolve("src/App.tsx", "./components/LazyPanel")).toEqual({
      specifier: "./components/LazyPanel",
      kind: "local",
      resolvedPath: "src/components/LazyPanel.tsx",
    });
    expect(resolver.resolve("src/App.tsx", "./App.css")).toEqual({
      specifier: "./App.css",
      kind: "local",
      resolvedPath: "src/App.css",
    });
    expect(resolver.resolve("src/App.tsx", "./assets/logo.svg")).toEqual({
      specifier: "./assets/logo.svg",
      kind: "local",
      resolvedPath: "src/assets/logo.svg",
    });
    expect(resolver.resolve("src/App.tsx", "react-dom/client")).toEqual({
      specifier: "react-dom/client",
      kind: "external",
      packageName: "react-dom",
    });
    expect(resolver.resolve("src/App.tsx", "node:fs")).toEqual({
      specifier: "node:fs",
      kind: "builtin",
      builtinName: "node:fs",
    });
    expect(resolver.resolve("src/App.tsx", "fs/promises")).toEqual({
      specifier: "fs/promises",
      kind: "builtin",
      builtinName: "fs/promises",
    });
    expect(resolver.resolve("src/App.tsx", "./missing-file")).toEqual({
      specifier: "./missing-file",
      kind: "unresolved",
    });
    expect(resolver.resolve("src/App.tsx", "@/missing-file")).toEqual({
      specifier: "@/missing-file",
      kind: "unresolved",
    });
  });

  it("classifies internal workspace packages before node_modules resolution", () => {
    const rootDir = fixtureDir("pnpm-monorepo");
    const { graph } = buildDependencyGraph(rootDir);
    const resolver = createModuleResolver({ rootDir, workspaces: graph.workspaces });

    expect(resolver.resolve("apps/web/src/main.ts", "@fixture/shared")).toEqual({
      specifier: "@fixture/shared",
      kind: "internal-workspace",
      packageName: "@fixture/shared",
      resolvedPath: "packages/shared",
      workspaceName: "@fixture/shared",
    });
    expect(resolver.resolve("apps/web/src/main.ts", "@fixture/shared/subpath")).toMatchObject({
      kind: "internal-workspace",
      packageName: "@fixture/shared",
      workspaceName: "@fixture/shared",
    });
    expect(resolver.resolve("apps/web/src/main.ts", "ms")).toEqual({
      specifier: "ms",
      kind: "external",
      packageName: "ms",
    });
  });

  it("follows package.json exports, #imports, and resolver alias overrides in a temp repo", async () => {
    await withTempRepo(async ({ dir, write }) => {
      await write(
        "package.json",
        JSON.stringify({
          name: "resolver-probe",
          type: "module",
          imports: { "#internal": "./src/internal.ts", "#missing": "./src/missing.ts" },
        }),
      );
      await write(
        "node_modules/sample-pkg/package.json",
        JSON.stringify({
          name: "sample-pkg",
          version: "1.0.0",
          exports: { ".": "./index.js", "./feature": "./feature.js" },
        }),
      );
      await write("node_modules/sample-pkg/index.js", "export const a = 1;\n");
      await write("node_modules/sample-pkg/feature.js", "export const b = 2;\n");
      await write("src/internal.ts", "export const internal = true;\n");
      await write("src/app.ts", "export {};\n");

      const resolver = createModuleResolver({
        rootDir: dir,
        workspaces: [],
        overrides: { alias: { "@custom": path.join(dir, "src") } },
      });

      expect(resolver.resolve("src/app.ts", "sample-pkg")).toEqual({
        specifier: "sample-pkg",
        kind: "external",
        packageName: "sample-pkg",
        resolvedPath: "node_modules/sample-pkg/index.js",
      });
      expect(resolver.resolve("src/app.ts", "sample-pkg/feature")).toEqual({
        specifier: "sample-pkg/feature",
        kind: "external",
        packageName: "sample-pkg",
        resolvedPath: "node_modules/sample-pkg/feature.js",
      });
      expect(resolver.resolve("src/app.ts", "#internal")).toEqual({
        specifier: "#internal",
        kind: "local",
        resolvedPath: "src/internal.ts",
      });
      expect(resolver.resolve("src/app.ts", "#missing")).toEqual({
        specifier: "#missing",
        kind: "unresolved",
      });
      expect(resolver.resolve("src/app.ts", "@custom/internal")).toEqual({
        specifier: "@custom/internal",
        kind: "local",
        resolvedPath: "src/internal.ts",
      });
      expect(resolver.resolve("src/app.ts", "./internal")).toEqual({
        specifier: "./internal",
        kind: "local",
        resolvedPath: "src/internal.ts",
      });
    });
  });

  it("does not emit resolved paths for packages resolved outside the repository root", async () => {
    await withTempRepo(async ({ dir, write }) => {
      await write(
        "workspace/package.json",
        JSON.stringify({ name: "outer-root-probe", type: "module" }),
      );
      await write("workspace/src/app.ts", "export {};\n");
      await write(
        "node_modules/outer-root-pkg/package.json",
        JSON.stringify({ name: "outer-root-pkg", version: "1.0.0", main: "./index.js" }),
      );
      await write("node_modules/outer-root-pkg/index.js", "export const outer = true;\n");

      const resolver = createModuleResolver({
        rootDir: path.join(dir, "workspace"),
        workspaces: [],
      });

      expect(resolver.resolve("src/app.ts", "outer-root-pkg")).toEqual({
        specifier: "outer-root-pkg",
        kind: "external",
        packageName: "outer-root-pkg",
      });
    });
  });

  it("maps TypeScript NodeNext .js specifiers to .ts sources", async () => {
    await withTempRepo(async ({ dir, write }) => {
      await write("package.json", JSON.stringify({ name: "ext-alias-probe", type: "module" }));
      await write("src/mod.ts", "export const value = 1;\n");
      await write("src/app.ts", 'import { value } from "./mod.js";\n');
      const resolver = createModuleResolver({ rootDir: dir, workspaces: [] });

      expect(resolver.resolve("src/app.ts", "./mod.js")).toEqual({
        specifier: "./mod.js",
        kind: "local",
        resolvedPath: "src/mod.ts",
      });
      expect(resolver.resolve("src/app.ts", "./missing.js")).toEqual({
        specifier: "./missing.js",
        kind: "unresolved",
      });
    });
  });
});
