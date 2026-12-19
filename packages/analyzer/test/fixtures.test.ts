import { analyzeUsage } from "@zetilace/sieve-analyzer";
import type {
  DependencyEdge,
  DependencyGraph,
  DependencyNode,
  WorkspaceInfo,
} from "@zetilace/sieve-graph";
import { buildDependencyGraph } from "@zetilace/sieve-graph";
import { describe, expect, it } from "vitest";

import {
  expectCanonicalUsage,
  FIXTURE_NAMES,
  fixtureDir,
  REPO_ROOT,
  requireRecord,
  withTempRepo,
} from "./helpers.js";

function lineColumn(line: string, needle: string): number {
  const index = line.indexOf(needle);
  if (index === -1) {
    throw new Error(`Needle ${needle} not found in ${line}`);
  }
  return index + 1;
}

function soleWorkspaceName(graph: DependencyGraph): string {
  const workspace = graph.workspaces[0];
  if (workspace === undefined) {
    throw new Error("Expected at least one workspace");
  }
  return workspace.name;
}

describe("analyzeUsage on fixtures", () => {
  for (const name of FIXTURE_NAMES) {
    it(`${name}: produces deterministic, canonical, path-safe output`, async () => {
      const rootDir = fixtureDir(name);
      const { graph, diagnostics: graphDiagnostics } = buildDependencyGraph(rootDir);
      expect(graphDiagnostics).toEqual([]);

      const first = await analyzeUsage(rootDir, graph);
      const second = await analyzeUsage(rootDir, graph);

      expect(JSON.stringify(second)).toBe(JSON.stringify(first));
      expectCanonicalUsage(first.usage);

      const serialized = JSON.stringify(first);
      expect(serialized).not.toContain(REPO_ROOT);
      expect(serialized).not.toContain("file://");
      expect(serialized).not.toContain("\\\\");
      for (const record of first.usage) {
        for (const evidence of record.evidence) {
          expect(evidence.file.startsWith("/")).toBe(false);
          expect(evidence.file.startsWith("./")).toBe(false);
          expect(evidence.line).toBeGreaterThanOrEqual(1);
          expect(evidence.column).toBeGreaterThanOrEqual(1);
          if (evidence.resolvedPath !== undefined) {
            expect(evidence.resolvedPath.startsWith("/")).toBe(false);
            expect(evidence.resolvedPath.includes("\\")).toBe(false);
          }
        }
      }
    });
  }

  it("node-basic: reports phantom, dynamic ambiguity, and multi-version paths", async () => {
    const rootDir = fixtureDir("node-basic");
    const { graph } = buildDependencyGraph(rootDir);
    const workspace = soleWorkspaceName(graph);
    const { usage, diagnostics, adapters } = await analyzeUsage(rootDir, graph);

    expect(adapters).toEqual([
      {
        workspace,
        path: ".",
        adapters: ["node"],
        entryPoints: ["src/index.js"],
      },
    ]);

    const debug = requireRecord(usage, workspace, "debug");
    expect(debug.status).toBe("USED");
    expect(debug.runtimeUsed).toBe(true);
    expect(debug.resolvedVersions).toEqual(["2.6.9", "4.4.3"]);
    expect(debug.evidence).toEqual([
      {
        file: "src/index.js",
        line: 4,
        column: 15,
        specifier: "debug",
        importKind: "cjs-require",
        boundary: "unknown",
        proof: "PROVEN",
        adapter: "node",
      },
    ]);

    expect(requireRecord(usage, workspace, "finalhandler").status).toBe("USED");

    const phantom = requireRecord(usage, workspace, "ms");
    expect(phantom.status).toBe("PHANTOM");
    expect(phantom.declaredSections).toEqual([]);
    expect(phantom.resolvedVersions).toEqual(["2.0.0", "2.1.3"]);
    expect(phantom.evidence[0]).toMatchObject({
      file: "src/index.js",
      line: 7,
      column: 12,
      specifier: "ms",
      importKind: "cjs-require",
    });

    // Dynamic require in dynamic-loader.js prevents guessing UNUSED for
    // declared but unobserved devDependencies in the same workspace.
    expect(requireRecord(usage, workspace, "es5-ext").status).toBe("INDETERMINATE");

    const typescript = requireRecord(usage, workspace, "typescript");
    expect(typescript.status).toBe("CONFIG_OR_PLUGIN");
    expect(typescript.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: "package.json",
          specifier: "tsc",
          importKind: "script-bin",
          proof: "ADAPTER",
          adapter: "node",
        }),
        expect.objectContaining({
          file: "tsconfig.json",
          importKind: "config-plugin",
          proof: "ADAPTER",
          adapter: "node",
        }),
      ]),
    );
    expect(usage.map((record) => record.packageName)).not.toContain("node:fs");

    expect(diagnostics).toEqual([
      {
        code: "DYNAMIC_REQUIRE",
        severity: "warning",
        message: "Dynamic require() with a non-literal argument cannot be resolved statically.",
        file: "src/dynamic-loader.js",
        line: 7,
        column: 10,
      },
    ]);
  });

  it("react-vite: records type-only usage, JSX runtime, and genuinely unused packages", async () => {
    const rootDir = fixtureDir("react-vite");
    const { graph } = buildDependencyGraph(rootDir);
    const workspace = soleWorkspaceName(graph);
    const { usage, diagnostics, adapters } = await analyzeUsage(rootDir, graph);

    expect(adapters).toEqual([
      {
        workspace,
        path: ".",
        adapters: ["node", "react"],
        entryPoints: ["index.html", "src/main.tsx"],
      },
    ]);

    const dayjs = requireRecord(usage, workspace, "dayjs");
    expect(dayjs.status).toBe("USED");
    expect(dayjs.runtimeUsed).toBe(false);
    expect(dayjs.typeOnlyUsed).toBe(true);
    expect(dayjs.evidence).toHaveLength(1);
    expect(dayjs.evidence[0]).toMatchObject({
      file: "src/App.tsx",
      line: 3,
      specifier: "dayjs",
      importKind: "type-only",
      boundary: "client",
      proof: "PROVEN",
      adapter: "react",
    });

    const react = requireRecord(usage, workspace, "react");
    expect(react.status).toBe("USED");
    expect(react.runtimeUsed).toBe(true);
    const jsxEvidence = react.evidence.filter((evidence) => evidence.importKind === "jsx-runtime");
    expect(jsxEvidence.length).toBeGreaterThan(0);
    for (const evidence of jsxEvidence) {
      expect(evidence.specifier).toBe("react/jsx-runtime");
      expect(evidence.proof).toBe("ADAPTER");
      expect(evidence.adapter).toBe("react");
      expect(evidence.boundary).toBe("client");
      expect(evidence.note).toBe("JSX syntax present");
    }

    expect(requireRecord(usage, workspace, "clsx").status).toBe("USED");
    expect(requireRecord(usage, workspace, "react-dom").status).toBe("USED");
    expect(requireRecord(usage, workspace, "lodash-es").status).toBe("UNUSED");

    const typescript = requireRecord(usage, workspace, "typescript");
    expect(typescript.status).toBe("CONFIG_OR_PLUGIN");
    expect(typescript.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ file: "package.json", importKind: "script-bin" }),
        expect.objectContaining({ file: "tsconfig.json", importKind: "config-plugin" }),
      ]),
    );

    const vite = requireRecord(usage, workspace, "vite");
    expect(vite.status).toBe("CONFIG_OR_PLUGIN");
    expect(vite.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ file: "package.json", importKind: "script-bin" }),
        expect.objectContaining({ file: "vite.config.ts", importKind: "config-plugin" }),
      ]),
    );

    const pluginReact = requireRecord(usage, workspace, "@vitejs/plugin-react");
    expect(pluginReact.status).toBe("CONFIG_OR_PLUGIN");
    expect(pluginReact.evidence).toEqual([
      {
        file: "vite.config.ts",
        line: 1,
        column: 19,
        specifier: "@vitejs/plugin-react",
        importKind: "config-plugin",
        boundary: "unknown",
        proof: "ADAPTER",
        adapter: "react",
        note: "Framework config file",
      },
    ]);

    // tsconfig aliases and local relative imports never become phantom packages.
    expect(usage.map((record) => record.packageName)).not.toContain("@");
    expect(diagnostics).toEqual([]);
  });

  it("nextjs-app: extracts App Router, Pages Router, middleware, and next subpaths", async () => {
    const rootDir = fixtureDir("nextjs-app");
    const { graph } = buildDependencyGraph(rootDir);
    const workspace = soleWorkspaceName(graph);
    const { usage, diagnostics, adapters } = await analyzeUsage(rootDir, graph);

    expect(adapters).toEqual([
      {
        workspace,
        path: ".",
        adapters: ["node", "next"],
        entryPoints: [
          "app/api/health/route.ts",
          "app/layout.tsx",
          "app/page.tsx",
          "middleware.ts",
          "pages/legacy.tsx",
        ],
      },
    ]);

    const next = requireRecord(usage, workspace, "next");
    expect(next.status).toBe("USED");
    expect(next.typeOnlyUsed).toBe(true);
    const specifiers = new Set(next.evidence.map((evidence) => evidence.specifier));
    expect(specifiers.has("next/server")).toBe(true);
    expect(specifiers.has("next/dynamic")).toBe(true);
    expect(specifiers.has("next/link")).toBe(true);
    expect(specifiers.has("next")).toBe(true);
    for (const evidence of next.evidence) {
      expect(evidence.adapter).toBe("next");
    }

    const evidenceAt = (specifier: string, file: string) =>
      next.evidence.find((evidence) => evidence.specifier === specifier && evidence.file === file);
    expect(evidenceAt("next/dynamic", "app/client-counter.tsx")?.boundary).toBe("client");
    expect(evidenceAt("next/link", "app/page.tsx")?.boundary).toBe("server");
    expect(evidenceAt("next/server", "app/api/health/route.ts")?.boundary).toBe("server");
    expect(evidenceAt("next/server", "middleware.ts")?.boundary).toBe("server");
    expect(evidenceAt("next", "pages/legacy.tsx")?.boundary).toBe("server");

    const react = requireRecord(usage, workspace, "react");
    expect(react.status).toBe("USED");
    expect(react.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: "app/client-counter.tsx",
          importKind: "esm-static",
          boundary: "client",
        }),
        expect.objectContaining({
          file: "app/layout.tsx",
          importKind: "type-only",
          boundary: "server",
        }),
        expect.objectContaining({
          file: "app/heavy-chart.tsx",
          importKind: "jsx-runtime",
          boundary: "shared",
        }),
      ]),
    );

    const zod = requireRecord(usage, workspace, "zod");
    expect(zod.status).toBe("USED");
    expect(zod.evidence[0]).toMatchObject({
      file: "app/actions.ts",
      importKind: "esm-static",
      boundary: "server",
    });

    const reactDom = requireRecord(usage, workspace, "react-dom");
    expect(reactDom.status).toBe("CONFIG_OR_PLUGIN");
    expect(reactDom.evidence).toEqual([
      expect.objectContaining({
        file: "package.json",
        importKind: "config-plugin",
        proof: "ADAPTER",
        adapter: "next",
        note: "Required by Next.js runtime",
      }),
    ]);

    const mdx = requireRecord(usage, workspace, "@next/mdx");
    expect(mdx.status).toBe("CONFIG_OR_PLUGIN");
    expect(mdx.evidence[0]).toMatchObject({
      file: "next.config.ts",
      importKind: "config-plugin",
      boundary: "unknown",
      proof: "ADAPTER",
      adapter: "next",
    });

    expect(requireRecord(usage, workspace, "typescript").status).toBe("CONFIG_OR_PLUGIN");
    expect(diagnostics).toEqual([]);
  });

  it("expo-rn: falls back to Babel for Flow syntax and records diagnostics", async () => {
    const rootDir = fixtureDir("expo-rn");
    const { graph } = buildDependencyGraph(rootDir);
    const workspace = soleWorkspaceName(graph);
    const { usage, diagnostics, adapters } = await analyzeUsage(rootDir, graph);

    expect(adapters).toEqual([
      {
        workspace,
        path: ".",
        adapters: ["node", "expo"],
        entryPoints: ["App.tsx", "index.js"],
      },
    ]);

    expect(diagnostics).toEqual([
      {
        code: "PARSE_FALLBACK_FLOW",
        severity: "info",
        message: "Flow syntax detected; parsed with the @babel/parser fallback.",
        file: "src/legacy-flow.js",
      },
    ]);

    const expo = requireRecord(usage, workspace, "expo");
    expect(expo.status).toBe("USED");
    const expoSpecifiers = new Set(expo.evidence.map((evidence) => evidence.specifier));
    expect(expoSpecifiers.has("expo")).toBe(true);
    expect(expoSpecifiers.has("expo/metro-config")).toBe(true);
    for (const evidence of expo.evidence) {
      expect(evidence.adapter).toBe("expo");
    }
    expect(expo.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: "index.js",
          importKind: "esm-static",
          boundary: "client",
        }),
        expect.objectContaining({
          file: "metro.config.js",
          importKind: "config-plugin",
          boundary: "unknown",
          proof: "ADAPTER",
        }),
      ]),
    );

    expect(requireRecord(usage, workspace, "expo-status-bar").status).toBe("USED");
    expect(requireRecord(usage, workspace, "react-native").status).toBe("USED");
    const react = requireRecord(usage, workspace, "react");
    expect(react.status).toBe("USED");
    expect(react.evidence.some((evidence) => evidence.importKind === "jsx-runtime")).toBe(true);

    const splash = requireRecord(usage, workspace, "expo-splash-screen");
    expect(splash.status).toBe("CONFIG_OR_PLUGIN");
    expect(splash.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: "app.json",
          specifier: "expo-splash-screen",
          importKind: "config-plugin",
          proof: "ADAPTER",
          adapter: "expo",
        }),
        expect.objectContaining({
          file: "package.json",
          importKind: "autolink-native",
          proof: "INDETERMINATE",
          adapter: "expo",
          note: "Native autolinking cannot be verified offline",
        }),
      ]),
    );

    const reanimated = requireRecord(usage, workspace, "react-native-reanimated");
    expect(reanimated.status).toBe("CONFIG_OR_PLUGIN");
    expect(reanimated.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: "babel.config.js",
          specifier: "react-native-reanimated/plugin",
          importKind: "config-plugin",
          proof: "ADAPTER",
        }),
        expect.objectContaining({
          file: "package.json",
          importKind: "autolink-native",
          proof: "INDETERMINATE",
        }),
      ]),
    );

    expect(requireRecord(usage, workspace, "babel-preset-expo").status).toBe("CONFIG_OR_PLUGIN");
    expect(requireRecord(usage, workspace, "@babel/core").status).toBe("CONFIG_OR_PLUGIN");
    expect(requireRecord(usage, workspace, "typescript").status).toBe("CONFIG_OR_PLUGIN");
  });

  it("pnpm-monorepo: keeps internal workspaces separate from external and duplicate packages", async () => {
    const rootDir = fixtureDir("pnpm-monorepo");
    const { graph } = buildDependencyGraph(rootDir);
    const { usage, diagnostics, adapters } = await analyzeUsage(rootDir, graph);

    expect(adapters).toEqual([
      {
        workspace: "@fixture/shared",
        path: "packages/shared",
        adapters: ["node"],
        entryPoints: ["packages/shared/src/index.ts"],
      },
      {
        workspace: "@fixture/web",
        path: "apps/web",
        adapters: ["node"],
        entryPoints: ["apps/web/src/main.ts"],
      },
      {
        workspace: "pnpm-monorepo-fixture",
        path: ".",
        adapters: ["node"],
        entryPoints: [],
      },
    ]);

    const internal = requireRecord(usage, "@fixture/web", "@fixture/shared");
    expect(internal.status).toBe("INTERNAL_WORKSPACE");
    expect(internal.declaredSections).toEqual(["dependencies"]);
    expect(internal.resolvedVersions).toEqual(["workspace:packages/shared"]);
    expect(internal.evidence).toEqual([
      {
        file: "apps/web/src/main.ts",
        line: 1,
        column: 45,
        specifier: "@fixture/shared",
        importKind: "esm-static",
        resolvedPath: "packages/shared",
        boundary: "unknown",
        proof: "PROVEN",
        adapter: "node",
      },
    ]);

    const webMs = requireRecord(usage, "@fixture/web", "ms");
    expect(webMs.status).toBe("USED");
    expect(webMs.resolvedVersions).toEqual(["2.0.0", "2.1.3"]);
    expect(webMs.shortestPaths).toHaveLength(2);

    const sharedMs = requireRecord(usage, "@fixture/shared", "ms");
    expect(sharedMs.status).toBe("USED");
    expect(sharedMs.resolvedVersions).toEqual(["2.0.0"]);
    expect(sharedMs.evidence[0]).toMatchObject({
      file: "packages/shared/src/index.ts",
      line: 1,
      specifier: "ms",
      importKind: "esm-static",
    });

    expect(diagnostics).toEqual([]);
  });
});

function syntheticWorkspace(): WorkspaceInfo {
  return {
    name: "synthetic-app",
    path: ".",
    adapters: ["node"],
    declaredDependencies: {
      "used-pkg": "^1.0.0",
      "type-pkg": "^1.0.0",
      "unused-pkg": "^1.0.0",
      "ambiguous-pkg": "^1.0.0",
    },
    declaredDevDependencies: {},
    declaredPeerDependencies: {},
    declaredOptionalDependencies: {},
  };
}

function syntheticNode(name: string): DependencyNode {
  return {
    id: `${name}@1.0.0`,
    name,
    version: "1.0.0",
    isInternal: false,
    isDevOnly: false,
    isOptional: false,
    directInWorkspaces: ["synthetic-app"],
    minDepth: 1,
  };
}

function syntheticGraph(): DependencyGraph {
  const names = ["used-pkg", "type-pkg", "unused-pkg", "ambiguous-pkg"];
  const edges: DependencyEdge[] = names.map((name) => ({
    from: "workspace:synthetic-app",
    to: `${name}@1.0.0`,
    kind: "dependencies",
  }));
  return {
    lockfile: "none",
    workspaces: [syntheticWorkspace()],
    nodes: names.map(syntheticNode),
    edges,
    cycles: [],
    duplicates: [],
  };
}

describe("analyzeUsage on a synthetic repository", () => {
  it("records unresolved local/alias diagnostics, ignores builtins, and downgrades unused packages", async () => {
    await withTempRepo(async ({ dir, write }) => {
      const appLines = [
        'import used from "used-pkg";',
        'import type { T } from "type-pkg";',
        'import phantom from "phantom-pkg";',
        'import "./missing-local";',
        'import alias from "@/missing-alias";',
        'import fs from "node:fs";',
        "export const value: T | null = used ?? phantom ?? alias ?? fs;",
      ];
      const dynamicLine = "export const load = (name: string) => require(name);";
      const brokenLine = "const = ;";
      const appSource = appLines.join("\n");
      await write("src/app.ts", appSource);
      await write("src/dynamic.ts", dynamicLine);
      await write("src/broken.ts", brokenLine);

      const result = await analyzeUsage(dir, syntheticGraph());
      expect(result.usage).toHaveLength(5);

      const used = requireRecord(result.usage, "synthetic-app", "used-pkg");
      expect(used.status).toBe("USED");
      expect(used.runtimeUsed).toBe(true);
      expect(used.evidence[0]).toMatchObject({
        file: "src/app.ts",
        line: 1,
        specifier: "used-pkg",
        importKind: "esm-static",
        adapter: "node",
      });

      const typeOnly = requireRecord(result.usage, "synthetic-app", "type-pkg");
      expect(typeOnly.status).toBe("USED");
      expect(typeOnly.runtimeUsed).toBe(false);
      expect(typeOnly.typeOnlyUsed).toBe(true);
      expect(typeOnly.evidence[0]).toMatchObject({
        file: "src/app.ts",
        line: 2,
        specifier: "type-pkg",
        importKind: "type-only",
      });

      const phantom = requireRecord(result.usage, "synthetic-app", "phantom-pkg");
      expect(phantom.status).toBe("PHANTOM");
      expect(phantom.declaredSections).toEqual([]);
      expect(phantom.evidence[0]).toMatchObject({
        file: "src/app.ts",
        line: 3,
        specifier: "phantom-pkg",
      });

      expect(requireRecord(result.usage, "synthetic-app", "unused-pkg").status).toBe(
        "INDETERMINATE",
      );
      expect(requireRecord(result.usage, "synthetic-app", "ambiguous-pkg").status).toBe(
        "INDETERMINATE",
      );
      expect(result.usage.map((record) => record.packageName)).not.toContain("fs");
      expect(result.usage.map((record) => record.packageName)).not.toContain("node:fs");

      const diagnosticSummary = result.diagnostics.map(
        (diagnostic) => `${diagnostic.code}:${diagnostic.file ?? ""}`,
      );
      expect(diagnosticSummary).toEqual([
        "DYNAMIC_REQUIRE:src/dynamic.ts",
        "PARSE_FAILED:src/broken.ts",
        "UNRESOLVED_SPECIFIER:src/app.ts",
        "UNRESOLVED_SPECIFIER:src/app.ts",
      ]);

      const dynamicDiagnostics = result.diagnostics.filter(
        (diagnostic) => diagnostic.code === "DYNAMIC_REQUIRE",
      );
      expect(dynamicDiagnostics).toEqual([
        {
          code: "DYNAMIC_REQUIRE",
          severity: "warning",
          message: "Dynamic require() with a non-literal argument cannot be resolved statically.",
          file: "src/dynamic.ts",
          line: 1,
          column: lineColumn(dynamicLine, "require"),
        },
      ]);

      const parseFailure = result.diagnostics.find(
        (diagnostic) => diagnostic.code === "PARSE_FAILED",
      );
      expect(parseFailure).toMatchObject({
        code: "PARSE_FAILED",
        severity: "warning",
        file: "src/broken.ts",
      });
      expect(parseFailure?.message).toContain("Unable to parse src/broken.ts");

      const unresolved = result.diagnostics.filter(
        (diagnostic) => diagnostic.code === "UNRESOLVED_SPECIFIER",
      );
      expect(unresolved).toEqual([
        {
          code: "UNRESOLVED_SPECIFIER",
          severity: "warning",
          message: 'Unable to resolve module specifier "./missing-local".',
          file: "src/app.ts",
          line: 4,
          column: lineColumn(appLines[3] ?? "", '"'),
        },
        {
          code: "UNRESOLVED_SPECIFIER",
          severity: "warning",
          message: 'Unable to resolve module specifier "@/missing-alias".',
          file: "src/app.ts",
          line: 5,
          column: lineColumn(appLines[4] ?? "", '"'),
        },
      ]);

      const overridden = await analyzeUsage(dir, syntheticGraph(), { adapter: "next" });
      const overriddenUsed = requireRecord(overridden.usage, "synthetic-app", "used-pkg");
      expect(overriddenUsed.evidence[0]?.adapter).toBe("next");
    });
  });

  it("excludes nested foreign projects that are not workspaces", async () => {
    await withTempRepo(async ({ dir, write }) => {
      await write(
        "package.json",
        JSON.stringify({ name: "foreign-project-probe", type: "module" }),
      );
      await write("src/index.ts", "export const root = 1;\n");
      await write(
        "fixtures/demo/package.json",
        JSON.stringify({ name: "demo-fixture", dependencies: { react: "^19.0.0" } }),
      );
      await write(
        "fixtures/demo/src/App.tsx",
        'import react from "react";\nexport const x = <div>{String(react)}</div>;\n',
      );
      await write("fixtures/demo/index.html", '<script src="./src/main.tsx"></script>\n');

      const { graph } = buildDependencyGraph(dir);
      expect(graph.workspaces.map((workspace) => workspace.name)).toEqual([
        "foreign-project-probe",
      ]);
      const analysis = await analyzeUsage(dir, graph);
      expect(analysis.usage).toEqual([]);
      expect(analysis.diagnostics).toEqual([]);
      expect(analysis.adapters).toEqual([
        {
          workspace: "foreign-project-probe",
          path: ".",
          adapters: ["node"],
          entryPoints: ["src/index.ts"],
        },
      ]);
    });
  });
});
