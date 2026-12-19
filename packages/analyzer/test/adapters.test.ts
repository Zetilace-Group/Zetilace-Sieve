import {
  analyzeUsage,
  classifyBoundary,
  collectWorkspaceAdapterPlan,
  createModuleResolver,
  getAdapter,
} from "@zetilace/sieve-analyzer";
import type { DependencyGraph } from "@zetilace/sieve-graph";
import { buildDependencyGraph } from "@zetilace/sieve-graph";
import { describe, expect, it } from "vitest";

import { fixtureDir, requireRecord, withTempRepo } from "./helpers.js";

function firstWorkspace(graph: DependencyGraph) {
  const workspace = graph.workspaces[0];
  if (workspace === undefined) {
    throw new Error("Expected at least one workspace");
  }
  return workspace;
}

describe("framework adapter detection and overrides", () => {
  it("auto-detects react and honors an explicit single-adapter override", async () => {
    const rootDir = fixtureDir("react-vite");
    const { graph } = buildDependencyGraph(rootDir);
    const workspace = firstWorkspace(graph);
    const auto = await analyzeUsage(rootDir, graph);

    expect(auto.adapters).toEqual([
      {
        workspace: workspace.name,
        path: ".",
        adapters: ["node", "react"],
        entryPoints: ["index.html", "src/main.tsx"],
      },
    ]);

    const forcedNode = await analyzeUsage(rootDir, graph, { adapter: "node" });
    expect(forcedNode.adapters[0]?.adapters).toEqual(["node"]);
    const dayjs = requireRecord(forcedNode.usage, workspace.name, "dayjs");
    expect(dayjs.evidence[0]).toMatchObject({
      file: "src/App.tsx",
      importKind: "type-only",
      boundary: "unknown",
      adapter: "node",
    });

    const forcedReact = await analyzeUsage(rootDir, graph, { adapter: "react" });
    expect(forcedReact.adapters[0]?.adapters).toEqual(["node", "react"]);
    expect(JSON.stringify(forcedReact)).toBe(JSON.stringify(auto));
  });

  it("reports detected adapters and entry points for every fixture", async () => {
    const expected: ReadonlyArray<{
      fixture: "node-basic" | "nextjs-app" | "expo-rn" | "pnpm-monorepo";
      adapters: string[][];
      entryPoints: string[][];
    }> = [
      {
        fixture: "node-basic",
        adapters: [["node"]],
        entryPoints: [["src/index.js"]],
      },
      {
        fixture: "nextjs-app",
        adapters: [["node", "next"]],
        entryPoints: [
          [
            "app/api/health/route.ts",
            "app/layout.tsx",
            "app/page.tsx",
            "middleware.ts",
            "pages/legacy.tsx",
          ],
        ],
      },
      {
        fixture: "expo-rn",
        adapters: [["node", "expo"]],
        entryPoints: [["App.tsx", "index.js"]],
      },
      {
        fixture: "pnpm-monorepo",
        adapters: [["node"], ["node"], ["node"]],
        entryPoints: [["packages/shared/src/index.ts"], ["apps/web/src/main.ts"], []],
      },
    ];

    for (const item of expected) {
      const rootDir = fixtureDir(item.fixture);
      const { graph } = buildDependencyGraph(rootDir);
      const result = await analyzeUsage(rootDir, graph);
      expect(result.adapters.map((summary) => summary.adapters)).toEqual(item.adapters);
      expect(result.adapters.map((summary) => summary.entryPoints)).toEqual(item.entryPoints);
    }
  });

  it("orders Expo platform extensions and Metro resolver fields", async () => {
    await withTempRepo(async ({ dir, write }) => {
      await write(
        "package.json",
        JSON.stringify({
          name: "expo-resolver-probe",
          dependencies: { expo: "~58.1.4", "react-native": "0.89.1" },
        }),
      );
      await write("src/only.ios.ts", "export const platform = 'ios';\n");
      await write("src/only.android.ts", "export const platform = 'android';\n");
      await write("src/only.native.ts", "export const platform = 'native';\n");
      await write("src/only.ts", "export const platform = 'web';\n");
      await write("src/only.tsx", "export const platform = 'also-web';\n");
      await write("src/second.android.ts", "export const platform = 'android';\n");
      await write("src/second.native.ts", "export const platform = 'native';\n");
      await write("src/third.native.ts", "export const platform = 'native';\n");
      await write("src/third.ts", "export const platform = 'web';\n");
      await write("src/fourth.web.ts", "export const platform = 'web';\n");
      await write("src/fourth.ts", "export const platform = 'fallback';\n");
      await write("src/fifth.ts", "export const platform = 'plain';\n");
      await write("src/app.ts", "export {};\n");

      const { graph } = buildDependencyGraph(dir);
      const workspace = firstWorkspace(graph);
      const plan = await collectWorkspaceAdapterPlan(dir, workspace, {});

      expect(plan.adapters).toEqual(["node", "expo"]);
      expect(plan.resolverOverrides?.extensions?.slice(0, 12)).toEqual([
        ".ios.ts",
        ".ios.tsx",
        ".ios.js",
        ".ios.jsx",
        ".android.ts",
        ".android.tsx",
        ".android.js",
        ".android.jsx",
        ".native.ts",
        ".native.tsx",
        ".native.js",
        ".native.jsx",
      ]);
      expect(plan.resolverOverrides?.extensions?.slice(12, 16)).toEqual([
        ".web.ts",
        ".web.tsx",
        ".web.js",
        ".web.jsx",
      ]);
      expect(plan.resolverOverrides?.mainFields).toEqual([
        "react-native",
        "browser",
        "module",
        "main",
      ]);

      const resolverOptions: Parameters<typeof createModuleResolver>[0] = {
        rootDir: dir,
        workspaces: graph.workspaces,
      };
      if (plan.resolverOverrides !== undefined) {
        resolverOptions.overrides = plan.resolverOverrides;
      }
      const resolver = createModuleResolver(resolverOptions);
      expect(resolver.resolve("src/app.ts", "./only")).toMatchObject({
        kind: "local",
        resolvedPath: "src/only.ios.ts",
      });
      expect(resolver.resolve("src/app.ts", "./second")).toMatchObject({
        kind: "local",
        resolvedPath: "src/second.android.ts",
      });
      expect(resolver.resolve("src/app.ts", "./third")).toMatchObject({
        kind: "local",
        resolvedPath: "src/third.native.ts",
      });
      expect(resolver.resolve("src/app.ts", "./fourth")).toMatchObject({
        kind: "local",
        resolvedPath: "src/fourth.web.ts",
      });
      expect(resolver.resolve("src/app.ts", "./fifth")).toMatchObject({
        kind: "local",
        resolvedPath: "src/fifth.ts",
      });
    });
  });

  it("extracts Expo config plugins, Babel presets/plugins, Metro config, and indeterminate autolinking", async () => {
    const rootDir = fixtureDir("expo-rn");
    const { graph } = buildDependencyGraph(rootDir);
    const plan = await collectWorkspaceAdapterPlan(rootDir, firstWorkspace(graph), {});
    const summaries = plan.nonImportUsages.map(
      (usage) => `${usage.file}:${usage.specifier}:${usage.importKind}:${usage.proof}`,
    );

    expect(summaries).toContain("app.json:expo-splash-screen:config-plugin:ADAPTER");
    expect(summaries).toContain("babel.config.js:babel-preset-expo:config-plugin:ADAPTER");
    expect(summaries).toContain(
      "babel.config.js:react-native-reanimated/plugin:config-plugin:ADAPTER",
    );
    expect(summaries).toContain("metro.config.js:expo:config-plugin:ADAPTER");
    expect(summaries).toContain("package.json:expo-splash-screen:autolink-native:INDETERMINATE");
    expect(summaries).toContain(
      "package.json:react-native-reanimated:autolink-native:INDETERMINATE",
    );
    for (const usage of plan.nonImportUsages) {
      expect(usage.adapter).toBe("expo");
    }
  });
});

describe("node adapter non-import usages", () => {
  it("parses package.json scripts, tsconfig extends/types, and config files", async () => {
    await withTempRepo(async ({ dir, write }) => {
      await write(
        "package.json",
        JSON.stringify(
          {
            name: "node-script-probe",
            scripts: {
              typecheck: "tsc --noEmit",
              lint: "biome check .",
              serve: "node server.js",
            },
            dependencies: { expo: "~58.1.4" },
            devDependencies: {
              "@babel/core": "^8.1.9",
              "@biomejs/biome": "2.6.11",
              "@types/node": "^26.6.12",
              typescript: "^6.0.3",
            },
          },
          null,
          2,
        ),
      );
      await write(
        "tsconfig.json",
        JSON.stringify(
          {
            extends: "expo/tsconfig.base",
            compilerOptions: {
              types: ["node"],
            },
          },
          null,
          2,
        ),
      );
      await write("babel.config.js", "module.exports = {};\n");
      await write("biome.json", "{}\n");

      const { graph } = buildDependencyGraph(dir);
      const plan = await collectWorkspaceAdapterPlan(dir, firstWorkspace(graph), {
        adapter: "node",
      });
      expect(plan.adapters).toEqual(["node"]);

      const summaries = plan.nonImportUsages.map(
        (usage) => `${usage.file}:${usage.specifier}:${usage.importKind}:${usage.proof}`,
      );
      expect(summaries).toContain("package.json:tsc:script-bin:ADAPTER");
      expect(summaries).toContain("package.json:biome:script-bin:ADAPTER");
      expect(summaries).toContain("tsconfig.json:expo/tsconfig.base:config-plugin:ADAPTER");
      expect(summaries).toContain("tsconfig.json:@types/node:type-only:ADAPTER");
      expect(summaries).toContain("tsconfig.json:typescript:config-plugin:ADAPTER");
      expect(summaries).toContain("babel.config.js:@babel/core:config-plugin:ADAPTER");
      expect(summaries).toContain("biome.json:@biomejs/biome:config-plugin:ADAPTER");
      expect(summaries.some((summary) => summary.includes(":node:"))).toBe(false);

      const scriptUsage = plan.nonImportUsages.find(
        (usage) => usage.file === "package.json" && usage.specifier === "tsc",
      );
      expect(scriptUsage).toMatchObject({
        packageName: "typescript",
        importKind: "script-bin",
        proof: "ADAPTER",
        note: "scripts.typecheck: tsc --noEmit",
      });
      expect(scriptUsage?.line).toBeGreaterThan(1);
    });
  });

  it("follows local tsconfig extends chains for inherited compiler types", async () => {
    await withTempRepo(async ({ dir, write }) => {
      await write(
        "package.json",
        JSON.stringify({
          name: "tsconfig-chain-probe",
          devDependencies: {
            "@types/node": "^26.6.12",
            typescript: "^6.0.3",
          },
        }),
      );
      await write(
        "tsconfig.base.json",
        JSON.stringify({ compilerOptions: { types: ["node"] } }, null, 2),
      );
      await write("tsconfig.json", JSON.stringify({ extends: "./tsconfig.base.json" }, null, 2));

      const { graph } = buildDependencyGraph(dir);
      const plan = await collectWorkspaceAdapterPlan(dir, firstWorkspace(graph), {
        adapter: "node",
      });
      const summaries = plan.nonImportUsages.map(
        (usage) => `${usage.file}:${usage.specifier}:${usage.importKind}:${usage.proof}`,
      );
      expect(summaries).toContain("tsconfig.base.json:@types/node:type-only:ADAPTER");
      expect(summaries).toContain("tsconfig.json:typescript:config-plugin:ADAPTER");
    });
  });

  it("attributes tsconfig types entries to declared @types packages over runtime packages", async () => {
    await withTempRepo(async ({ dir, write }) => {
      await write(
        "package.json",
        JSON.stringify({
          name: "tsconfig-types-probe",
          dependencies: { semver: "^7.8.6" },
          devDependencies: {
            "@types/semver": "^7.8.0",
            typescript: "^6.0.3",
          },
        }),
      );
      await write(
        "tsconfig.json",
        JSON.stringify({ compilerOptions: { types: ["node", "semver"] } }, null, 2),
      );

      const { graph } = buildDependencyGraph(dir);
      const plan = await collectWorkspaceAdapterPlan(dir, firstWorkspace(graph), {
        adapter: "node",
      });
      const summaries = plan.nonImportUsages.map(
        (usage) => `${usage.file}:${usage.specifier}:${usage.importKind}:${usage.proof}`,
      );
      expect(summaries).toContain("tsconfig.json:@types/semver:type-only:ADAPTER");
      expect(summaries.some((summary) => summary.includes("tsconfig.json:semver:"))).toBe(false);
    });
  });
});

describe("next adapter config and boundaries", () => {
  it("extracts transpilePackages, required react-dom, and convention entry points", async () => {
    await withTempRepo(async ({ dir, write }) => {
      await write(
        "package.json",
        JSON.stringify({
          name: "next-config-probe",
          dependencies: {
            next: "^16.5.3",
            react: "^19.3.1",
            "react-dom": "^19.3.1",
            zod: "^4.6.7",
          },
          devDependencies: { typescript: "^6.0.3" },
        }),
      );
      await write(
        "next.config.ts",
        [
          "const config = {",
          '  transpilePackages: ["zod", "./local-package"],',
          "};",
          "export default config;",
          "",
        ].join("\n"),
      );
      await write("app/page.tsx", "export default function Page() { return null; }\n");
      await write("app/widget.tsx", "export function Widget() { return null; }\n");
      await write("middleware.ts", "export function middleware() {}\n");
      await write("pages/legacy.tsx", "export default function Legacy() { return null; }\n");

      const { graph } = buildDependencyGraph(dir);
      const workspace = firstWorkspace(graph);
      const plan = await collectWorkspaceAdapterPlan(dir, workspace, {});

      expect(plan.adapters).toEqual(["node", "next"]);
      expect(plan.entryPoints).toEqual(["app/page.tsx", "middleware.ts", "pages/legacy.tsx"]);

      const transpiled = plan.nonImportUsages.find(
        (usage) => usage.file === "next.config.ts" && usage.specifier === "zod",
      );
      expect(transpiled).toMatchObject({
        packageName: "zod",
        importKind: "config-plugin",
        proof: "ADAPTER",
        adapter: "next",
        note: "next.config transpilePackages",
      });
      expect(
        plan.nonImportUsages.some(
          (usage) =>
            usage.specifier === "react-dom" && usage.note === "Required by Next.js runtime",
        ),
      ).toBe(true);
      expect(plan.nonImportUsages.some((usage) => usage.specifier === "./local-package")).toBe(
        false,
      );
    });
  });

  it("classifies App Router, Pages Router, directive, and shared boundaries", () => {
    expect(
      classifyBoundary(["node", "next"], "app/page.tsx", "export default function Page() {}"),
    ).toBe("server");
    expect(
      classifyBoundary(
        ["node", "next"],
        "src/app/dashboard/layout.tsx",
        "export default function Layout() {}",
      ),
    ).toBe("server");
    expect(
      classifyBoundary(
        ["node", "next"],
        "app/client-counter.tsx",
        '"use client";\nimport { useState } from "react";',
      ),
    ).toBe("client");
    expect(
      classifyBoundary(
        ["node", "next"],
        "app/actions.ts",
        '// comment\n"use server";\nexport async function action() {}',
      ),
    ).toBe("server");
    expect(
      classifyBoundary(["node", "next"], "app/api/health/route.ts", "export function GET() {}"),
    ).toBe("server");
    expect(
      classifyBoundary(["node", "next"], "middleware.ts", "export function middleware() {}"),
    ).toBe("server");
    expect(
      classifyBoundary(
        ["node", "next"],
        "pages/legacy.tsx",
        "export const getServerSideProps = async () => ({ props: {} });",
      ),
    ).toBe("server");
    expect(
      classifyBoundary(["node", "next"], "pages/plain.tsx", "export default function Plain() {}"),
    ).toBe("shared");
    expect(
      classifyBoundary(["node", "next"], "components/panel.tsx", "export function Panel() {}"),
    ).toBe("shared");
    expect(classifyBoundary(["node", "next"], "next.config.ts", "export default {};")).toBe(
      "unknown",
    );
    expect(
      classifyBoundary(["node", "react"], "src/App.tsx", "export default function App() {}"),
    ).toBe("client");
    expect(classifyBoundary(["node", "expo"], "App.tsx", "export default function App() {}")).toBe(
      "client",
    );
    expect(classifyBoundary(["node"], "src/index.ts", "export const value = 1;")).toBe("unknown");
  });

  it("exposes adapter descriptors through getAdapter", () => {
    const fakeWorkspace = {
      rootDir: "/repo",
      workspace: {
        name: "probe",
        path: ".",
        adapters: [],
        declaredDependencies: { next: "^16.5.3" },
        declaredDevDependencies: {},
        declaredPeerDependencies: {},
        declaredOptionalDependencies: {},
      },
      files: [],
      contents: new Map<string, string>(),
    };
    expect(getAdapter("node").detect(fakeWorkspace)).toBe(true);
    expect(getAdapter("next").detect(fakeWorkspace)).toBe(true);
    expect(getAdapter("react").detect(fakeWorkspace)).toBe(false);
    expect(getAdapter("expo").detect(fakeWorkspace)).toBe(false);
  });
});
