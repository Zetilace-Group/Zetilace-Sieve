import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DependencyGraph } from "@zetilace/sieve-graph";

import {
  buildDependencyGraph,
  compareStringArrays,
  compareText,
  compareVersions,
  tracePackage,
} from "@zetilace/sieve-graph";
import { describe, expect, it } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const FIXTURE_NAMES = [
  "node-basic",
  "react-vite",
  "nextjs-app",
  "expo-rn",
  "pnpm-monorepo",
] as const;

function fixtureDir(name: (typeof FIXTURE_NAMES)[number]): string {
  return path.join(REPO_ROOT, "fixtures", name);
}

function nodeById(graph: DependencyGraph, id: string) {
  const node = graph.nodes.find((candidate) => candidate.id === id);
  if (!node) {
    throw new Error(`Missing node ${id}`);
  }
  return node;
}

function hasEdge(graph: DependencyGraph, from: string, to: string, kind?: string): boolean {
  return graph.edges.some(
    (edge) => edge.from === from && edge.to === to && (kind === undefined || edge.kind === kind),
  );
}

function expectCanonicalGraph(graph: DependencyGraph): void {
  const workspaceKeys = graph.workspaces.map((workspace) => [workspace.name, workspace.path]);
  expect(workspaceKeys).toEqual(
    [...workspaceKeys].sort((a, b) => {
      const byName = compareText(a[0] ?? "", b[0] ?? "");
      return byName !== 0 ? byName : compareText(a[1] ?? "", b[1] ?? "");
    }),
  );

  const nodeIds = graph.nodes.map((node) => node.id);
  expect(nodeIds).toEqual([...nodeIds].sort(compareText));
  expect(new Set(nodeIds).size).toBe(nodeIds.length);

  const edgeKeys = graph.edges.map(
    (edge) => `${edge.from}\u0000${edge.to}\u0000${edge.kind}\u0000${edge.range ?? ""}`,
  );
  expect(edgeKeys).toEqual([...edgeKeys].sort(compareText));

  const nodeSet = new Set(nodeIds);
  const directedPairs = new Set(graph.edges.map((edge) => `${edge.from}\u0000${edge.to}`));
  const cycleKeys = graph.cycles.map((cycle) => cycle.join("\u0000"));
  expect(cycleKeys).toEqual([...cycleKeys].sort(compareText));
  expect(new Set(cycleKeys).size).toBe(cycleKeys.length);
  for (const cycle of graph.cycles) {
    expect(cycle.length).toBeGreaterThan(0);
    expect(new Set(cycle).size).toBe(cycle.length);
    expect(cycle[0]).toBe([...cycle].sort(compareText)[0]);
    for (let index = 0; index < cycle.length; index += 1) {
      const from = cycle[index];
      const to = cycle[(index + 1) % cycle.length];
      expect(from).toBeDefined();
      expect(to).toBeDefined();
      if (from !== undefined) {
        expect(nodeSet.has(from)).toBe(true);
      }
      expect(directedPairs.has(`${from}\u0000${to}`)).toBe(true);
    }
  }

  const duplicateNames = graph.duplicates.map((entry) => entry.name);
  expect(duplicateNames).toEqual([...duplicateNames].sort(compareText));
  for (const entry of graph.duplicates) {
    expect(entry.versions.length).toBeGreaterThan(1);
    expect(new Set(entry.versions).size).toBe(entry.versions.length);
    const sortedVersions = [...entry.versions].sort((a, b) => {
      const cmp = compareVersions(a, b);
      return cmp !== 0 ? cmp : compareText(a, b);
    });
    expect(entry.versions).toEqual(sortedVersions);
  }

  const cyclePaths = graph.cycles.map((cycle) => cycle);
  expect(cyclePaths).toEqual([...cyclePaths].sort(compareStringArrays));
}

describe("determinism across all fixtures", () => {
  it.each(FIXTURE_NAMES)("%s produces byte-identical results on repeated runs", (name) => {
    const first = buildDependencyGraph(fixtureDir(name));
    const second = buildDependencyGraph(fixtureDir(name));
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first).toEqual(second);
    expectCanonicalGraph(first.graph);
    expect(JSON.stringify(first)).not.toContain(REPO_ROOT);
  });
});

describe("fixture: node-basic (npm v3)", () => {
  const result = buildDependencyGraph(fixtureDir("node-basic"));
  const graph = result.graph;

  it("parses the npm lockfile with no diagnostics", () => {
    expect(result.rootName).toBe("node-basic-fixture");
    expect(graph.lockfile).toBe("npm");
    expect(result.diagnostics).toEqual([]);
    expect(graph.workspaces).toHaveLength(1);
    expect(graph.workspaces[0]?.name).toBe("node-basic-fixture");
    expect(graph.workspaces[0]?.path).toBe(".");
    expect(Object.keys(graph.workspaces[0]?.declaredDependencies ?? {})).toEqual([
      "debug",
      "finalhandler",
    ]);
    expect(Object.keys(graph.workspaces[0]?.declaredDevDependencies ?? {})).toEqual([
      "es5-ext",
      "typescript",
    ]);
  });

  it("builds depths, dev flags, and declared-vs-transitive nodes", () => {
    expect(graph.nodes).toHaveLength(23);
    const workspaceNode = nodeById(graph, "node-basic-fixture@workspace:.");
    expect(workspaceNode).toMatchObject({
      isInternal: true,
      isDevOnly: false,
      isOptional: false,
      minDepth: 0,
    });

    expect(nodeById(graph, "debug@4.4.3")).toMatchObject({
      isInternal: false,
      isDevOnly: false,
      isOptional: false,
      directInWorkspaces: ["node-basic-fixture"],
      minDepth: 1,
    });
    expect(nodeById(graph, "finalhandler@1.3.2")).toMatchObject({
      directInWorkspaces: ["node-basic-fixture"],
      minDepth: 1,
    });
    expect(nodeById(graph, "debug@2.6.9")).toMatchObject({
      directInWorkspaces: [],
      isDevOnly: false,
      minDepth: 2,
    });
    expect(nodeById(graph, "ms@2.0.0").minDepth).toBe(3);
    expect(nodeById(graph, "ms@2.1.3").minDepth).toBe(2);
    expect(nodeById(graph, "es5-ext@0.10.64")).toMatchObject({
      isDevOnly: true,
      directInWorkspaces: ["node-basic-fixture"],
      minDepth: 1,
    });
    expect(nodeById(graph, "typescript@6.0.3")).toMatchObject({
      isDevOnly: true,
      directInWorkspaces: ["node-basic-fixture"],
      minDepth: 1,
    });
    expect(nodeById(graph, "d@1.0.2").isDevOnly).toBe(true);
  });

  it("resolves nested duplicates and dependency edges", () => {
    expect(graph.duplicates).toEqual([
      { name: "debug", versions: ["2.6.9", "4.4.3"] },
      { name: "ms", versions: ["2.0.0", "2.1.3"] },
    ]);
    expect(hasEdge(graph, "workspace:node-basic-fixture", "debug@4.4.3", "dependencies")).toBe(
      true,
    );
    expect(
      hasEdge(graph, "workspace:node-basic-fixture", "es5-ext@0.10.64", "devDependencies"),
    ).toBe(true);
    expect(hasEdge(graph, "finalhandler@1.3.2", "debug@2.6.9", "transitive")).toBe(true);
    expect(hasEdge(graph, "debug@2.6.9", "ms@2.0.0", "transitive")).toBe(true);
    expect(hasEdge(graph, "debug@4.4.3", "ms@2.1.3", "transitive")).toBe(true);
    const edge = graph.edges.find(
      (candidate) => candidate.from === "finalhandler@1.3.2" && candidate.to === "debug@2.6.9",
    );
    expect(edge?.range).toBe("2.6.9");
  });

  it("detects canonical elementary cycles", () => {
    expect(graph.cycles).toHaveLength(8);
    expect(graph.cycles).toContainEqual(["es5-ext@0.10.64", "es6-iterator@2.0.3"]);
    expect(graph.cycles).toContainEqual(["d@1.0.2", "es5-ext@0.10.64", "es6-iterator@2.0.3"]);
    expect(graph.cycles).toContainEqual(["es5-ext@0.10.64", "esniff@2.0.1", "event-emitter@0.3.7"]);
  });

  it("traces shortest paths across duplicate versions", () => {
    const trace = tracePackage(graph, "debug");
    expect(trace).toEqual({
      packageName: "debug",
      versions: ["2.6.9", "4.4.3"],
      paths: [
        ["workspace:node-basic-fixture", "debug@4.4.3"],
        ["workspace:node-basic-fixture", "finalhandler@1.3.2", "debug@2.6.9"],
      ],
    });

    const msTrace = tracePackage(graph, "ms");
    expect(msTrace.versions).toEqual(["2.0.0", "2.1.3"]);
    expect(msTrace.paths).toEqual([
      ["workspace:node-basic-fixture", "debug@4.4.3", "ms@2.1.3"],
      ["workspace:node-basic-fixture", "finalhandler@1.3.2", "debug@2.6.9", "ms@2.0.0"],
    ]);

    const capped = tracePackage(graph, "ms", { maxPaths: 1 });
    expect(capped.paths).toEqual([["workspace:node-basic-fixture", "debug@4.4.3", "ms@2.1.3"]]);
  });

  it("honors maxCycles deterministically", () => {
    const capped = buildDependencyGraph(fixtureDir("node-basic"), { maxCycles: 1 });
    expect(capped.graph.cycles).toHaveLength(1);
    expect(capped.graph.cycles[0]).toEqual(graph.cycles[0]);
  });
});

describe("fixture: react-vite (pnpm v9)", () => {
  const result = buildDependencyGraph(fixtureDir("react-vite"));
  const graph = result.graph;

  it("parses pnpm v9 snapshots and peer suffixes", () => {
    expect(result.rootName).toBe("react-vite-fixture");
    expect(graph.lockfile).toBe("pnpm");
    expect(result.diagnostics).toEqual([]);
    expect(graph.nodes).toHaveLength(25);
    expect(graph.nodes.some((node) => node.id.includes("("))).toBe(false);
    expect(graph.duplicates).toEqual([]);
    expect(graph.cycles).toEqual([]);
    expect(nodeById(graph, "react-dom@19.3.1")).toMatchObject({
      directInWorkspaces: ["react-vite-fixture"],
      minDepth: 1,
      isDevOnly: false,
    });
    expect(nodeById(graph, "@types/react-dom@19.3.0")).toMatchObject({
      directInWorkspaces: ["react-vite-fixture"],
      minDepth: 1,
      isDevOnly: true,
    });
    expect(hasEdge(graph, "react-dom@19.3.1", "react@19.3.1", "transitive")).toBe(true);
    expect(hasEdge(graph, "react-dom@19.3.1", "scheduler@0.28.0", "transitive")).toBe(true);
  });

  it("distinguishes runtime and dev-only transitive subtrees", () => {
    expect(nodeById(graph, "scheduler@0.28.0")).toMatchObject({
      minDepth: 2,
      isDevOnly: false,
    });
    expect(nodeById(graph, "vite@8.4.4")).toMatchObject({
      minDepth: 1,
      isDevOnly: true,
    });
    expect(nodeById(graph, "picomatch@4.0.7")).toMatchObject({
      minDepth: 2,
      isDevOnly: true,
    });
    expect(hasEdge(graph, "@vitejs/plugin-react@6.3.1", "vite@8.4.4", "transitive")).toBe(true);
  });

  it("traces direct dependencies", () => {
    expect(tracePackage(graph, "dayjs", { workspace: "react-vite-fixture" })).toEqual({
      packageName: "dayjs",
      versions: ["1.11.23"],
      paths: [["workspace:react-vite-fixture", "dayjs@1.11.23"]],
    });
  });
});

describe("fixture: nextjs-app (Yarn Berry)", () => {
  const result = buildDependencyGraph(fixtureDir("nextjs-app"));
  const graph = result.graph;

  it("parses Yarn Berry YAML descriptors and resolutions", () => {
    expect(result.rootName).toBe("nextjs-app-fixture");
    expect(graph.lockfile).toBe("yarn-berry");
    expect(result.diagnostics).toEqual([]);
    expect(graph.nodes).toHaveLength(22);
    expect(graph.duplicates).toEqual([]);
    expect(graph.cycles).toEqual([]);
    expect(nodeById(graph, "next@16.5.3")).toMatchObject({
      directInWorkspaces: ["nextjs-app-fixture"],
      minDepth: 1,
      isDevOnly: false,
    });
    expect(nodeById(graph, "@next/mdx@16.5.3")).toMatchObject({
      directInWorkspaces: ["nextjs-app-fixture"],
      minDepth: 1,
    });
    expect(nodeById(graph, "source-map@0.7.0")).toMatchObject({
      minDepth: 2,
      isDevOnly: false,
    });
    expect(nodeById(graph, "client-only@0.0.1")).toMatchObject({
      minDepth: 3,
      isDevOnly: false,
    });
    expect(nodeById(graph, "typescript@6.0.3")).toMatchObject({
      minDepth: 1,
      isDevOnly: true,
    });
    expect(hasEdge(graph, "next@16.5.3", "@next/env@16.5.3", "transitive")).toBe(true);
    expect(hasEdge(graph, "@next/mdx@16.5.3", "source-map@0.7.0", "transitive")).toBe(true);
    expect(hasEdge(graph, "styled-jsx@5.1.6", "client-only@0.0.1", "transitive")).toBe(true);
  });

  it("traces deep transitive chains", () => {
    expect(tracePackage(graph, "client-only")).toEqual({
      packageName: "client-only",
      versions: ["0.0.1"],
      paths: [
        ["workspace:nextjs-app-fixture", "next@16.5.3", "styled-jsx@5.1.6", "client-only@0.0.1"],
      ],
    });
  });
});

describe("fixture: expo-rn (bun.lock JSONC)", () => {
  const result = buildDependencyGraph(fixtureDir("expo-rn"));
  const graph = result.graph;

  it("parses comments and trailing commas in bun.lock", () => {
    expect(result.rootName).toBe("expo-rn-fixture");
    expect(graph.lockfile).toBe("bun-text");
    expect(result.diagnostics).toEqual([]);
    expect(graph.nodes).toHaveLength(17);
    expect(graph.duplicates).toEqual([]);
    expect(graph.cycles).toEqual([]);
  });

  it("marks packages reachable from runtime deps as non-dev even when also declared dev", () => {
    expect(nodeById(graph, "@babel/core@8.1.9")).toMatchObject({
      minDepth: 1,
      isDevOnly: true,
    });
    expect(nodeById(graph, "typescript@6.0.3")).toMatchObject({
      minDepth: 1,
      isDevOnly: true,
    });
    expect(nodeById(graph, "babel-preset-expo@58.0.31")).toMatchObject({
      minDepth: 1,
      isDevOnly: false,
      directInWorkspaces: ["expo-rn-fixture"],
    });
    expect(nodeById(graph, "debug@4.4.3")).toMatchObject({
      minDepth: 2,
      isDevOnly: false,
    });
    expect(nodeById(graph, "ms@2.1.3")).toMatchObject({
      minDepth: 3,
      isDevOnly: false,
    });
    expect(nodeById(graph, "csstype@3.2.4")).toMatchObject({
      minDepth: 2,
      isDevOnly: true,
    });
    expect(hasEdge(graph, "expo@58.1.4", "babel-preset-expo@58.0.31", "transitive")).toBe(true);
    expect(hasEdge(graph, "babel-preset-expo@58.0.31", "debug@4.4.3", "transitive")).toBe(true);
  });

  it("traces shortest chains in the bun lockfile", () => {
    expect(tracePackage(graph, "ms")).toEqual({
      packageName: "ms",
      versions: ["2.1.3"],
      paths: [
        ["workspace:expo-rn-fixture", "babel-preset-expo@58.0.31", "debug@4.4.3", "ms@2.1.3"],
      ],
    });
  });
});

describe("fixture: pnpm-monorepo (workspaces)", () => {
  const result = buildDependencyGraph(fixtureDir("pnpm-monorepo"));
  const graph = result.graph;

  it("discovers workspaces via pnpm-workspace.yaml", () => {
    expect(result.rootName).toBe("pnpm-monorepo-fixture");
    expect(graph.lockfile).toBe("pnpm");
    expect(result.diagnostics).toEqual([]);
    expect(graph.workspaces.map((workspace) => [workspace.name, workspace.path])).toEqual([
      ["@fixture/shared", "packages/shared"],
      ["@fixture/web", "apps/web"],
      ["pnpm-monorepo-fixture", "."],
    ]);
    expect(graph.workspaces[0]?.declaredDependencies).toEqual({ ms: "2.0.0" });
    expect(graph.workspaces[1]?.declaredDependencies).toEqual({
      "@fixture/shared": "workspace:*",
      ms: "^2.1.3",
    });
    expect(graph.workspaces[2]?.declaredDependencies).toEqual({});
  });

  it("links internal workspace packages and keeps duplicate external versions", () => {
    expect(graph.nodes.map((node) => node.id)).toEqual([
      "@fixture/shared@workspace:packages/shared",
      "@fixture/web@workspace:apps/web",
      "ms@2.0.0",
      "ms@2.1.3",
      "pnpm-monorepo-fixture@workspace:.",
    ]);
    expect(graph.edges).toEqual([
      {
        from: "workspace:@fixture/shared",
        to: "ms@2.0.0",
        kind: "dependencies",
        range: "2.0.0",
      },
      {
        from: "workspace:@fixture/web",
        to: "@fixture/shared@workspace:packages/shared",
        kind: "dependencies",
        range: "workspace:*",
      },
      {
        from: "workspace:@fixture/web",
        to: "ms@2.1.3",
        kind: "dependencies",
        range: "^2.1.3",
      },
    ]);
    expect(graph.duplicates).toEqual([{ name: "ms", versions: ["2.0.0", "2.1.3"] }]);
    expect(graph.cycles).toEqual([]);
    expect(nodeById(graph, "@fixture/shared@workspace:packages/shared")).toMatchObject({
      isInternal: true,
      minDepth: 0,
      directInWorkspaces: ["@fixture/web"],
    });
    expect(nodeById(graph, "ms@2.0.0")).toMatchObject({
      minDepth: 1,
      isDevOnly: false,
      directInWorkspaces: ["@fixture/shared"],
    });
    expect(nodeById(graph, "ms@2.1.3")).toMatchObject({
      minDepth: 1,
      isDevOnly: false,
      directInWorkspaces: ["@fixture/web"],
    });
  });

  it("traces paths globally and per workspace, including across internal workspaces", () => {
    expect(tracePackage(graph, "ms")).toEqual({
      packageName: "ms",
      versions: ["2.0.0", "2.1.3"],
      paths: [
        ["workspace:@fixture/shared", "ms@2.0.0"],
        ["workspace:@fixture/web", "ms@2.1.3"],
      ],
    });
    expect(tracePackage(graph, "ms", { workspace: "@fixture/web" })).toEqual({
      packageName: "ms",
      versions: ["2.0.0", "2.1.3"],
      paths: [
        ["workspace:@fixture/web", "@fixture/shared@workspace:packages/shared", "ms@2.0.0"],
        ["workspace:@fixture/web", "ms@2.1.3"],
      ],
    });
    expect(tracePackage(graph, "ms", { workspace: "apps/web", maxPaths: 1 }).paths).toEqual([
      ["workspace:@fixture/web", "@fixture/shared@workspace:packages/shared", "ms@2.0.0"],
    ]);
    expect(tracePackage(graph, "@fixture/shared", { workspace: "@fixture/web" }).paths).toEqual([
      ["workspace:@fixture/web", "@fixture/shared@workspace:packages/shared"],
    ]);
  });
});
