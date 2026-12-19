import type { DependencyGraph } from "@zetilace/sieve-graph";

import { tracePackage } from "@zetilace/sieve-graph";
import { describe, expect, it } from "vitest";

import { detectCycles } from "../src/algorithms.js";

describe("detectCycles", () => {
  it("returns no cycles for an acyclic diamond graph", () => {
    expect(
      detectCycles(
        ["a", "b", "c", "d"],
        [
          { from: "a", to: "b" },
          { from: "a", to: "c" },
          { from: "b", to: "d" },
          { from: "c", to: "d" },
        ],
      ),
    ).toEqual([]);
  });

  it("detects self loops and elementary cycles in canonical rotation", () => {
    expect(
      detectCycles(
        ["c", "b", "a"],
        [
          { from: "a", to: "b" },
          { from: "b", to: "a" },
          { from: "b", to: "c" },
          { from: "c", to: "b" },
          { from: "c", to: "c" },
        ],
      ),
    ).toEqual([["a", "b"], ["b", "c"], ["c"]]);
  });

  it("ignores duplicate edges and edges touching unknown nodes", () => {
    expect(
      detectCycles(
        ["b", "a"],
        [
          { from: "a", to: "b" },
          { from: "a", to: "b" },
          { from: "b", to: "a" },
          { from: "b", to: "missing" },
          { from: "missing", to: "a" },
        ],
      ),
    ).toEqual([["a", "b"]]);
  });

  it("respects maxCycles deterministically", () => {
    const nodes = ["a", "b", "c"];
    const edges = [
      { from: "a", to: "a" },
      { from: "a", to: "b" },
      { from: "b", to: "a" },
      { from: "b", to: "c" },
      { from: "c", to: "b" },
    ];
    expect(detectCycles(nodes, edges, 0)).toEqual([]);
    expect(detectCycles(nodes, edges, 2)).toEqual([["a"], ["a", "b"]]);
    expect(detectCycles(nodes, edges, 100)).toEqual([["a"], ["a", "b"], ["b", "c"]]);
  });

  // 2000-node Johnson enumeration is CPU-heavy on mobile/emulated runners.
  const deepGraphTimeoutMs = 30_000;

  it(
    "handles deep graphs iteratively without recursion overflow",
    () => {
      const size = 2000;
      const nodes = Array.from(
        { length: size },
        (_, index) => `node-${index.toString().padStart(4, "0")}`,
      );
      const edges = nodes.map((node, index) => ({
        from: node,
        to: nodes[(index + 1) % size] ?? node,
      }));
      const cycles = detectCycles(nodes, edges, 10);
      expect(cycles).toHaveLength(1);
      expect(cycles[0]).toHaveLength(size);
      expect(cycles[0]?.[0]).toBe("node-0000");
    },
    deepGraphTimeoutMs,
  );
});

describe("tracePackage", () => {
  const graph: DependencyGraph = {
    lockfile: "none",
    workspaces: [
      {
        name: "app",
        path: ".",
        adapters: [],
        declaredDependencies: { a: "^1.0.0", b: "^1.0.0" },
        declaredDevDependencies: {},
        declaredPeerDependencies: {},
        declaredOptionalDependencies: {},
      },
    ],
    nodes: [
      {
        id: "a@1.0.0",
        name: "a",
        version: "1.0.0",
        isInternal: false,
        isDevOnly: false,
        isOptional: false,
        directInWorkspaces: ["app"],
        minDepth: 1,
      },
      {
        id: "app@workspace:.",
        name: "app",
        version: "workspace:.",
        isInternal: true,
        isDevOnly: false,
        isOptional: false,
        directInWorkspaces: [],
        minDepth: 0,
      },
      {
        id: "b@1.0.0",
        name: "b",
        version: "1.0.0",
        isInternal: false,
        isDevOnly: false,
        isOptional: false,
        directInWorkspaces: ["app"],
        minDepth: 1,
      },
      {
        id: "c@1.0.0",
        name: "c",
        version: "1.0.0",
        isInternal: false,
        isDevOnly: false,
        isOptional: false,
        directInWorkspaces: [],
        minDepth: 2,
      },
    ],
    edges: [
      { from: "workspace:app", to: "a@1.0.0", kind: "dependencies", range: "^1.0.0" },
      { from: "workspace:app", to: "b@1.0.0", kind: "dependencies", range: "^1.0.0" },
      { from: "a@1.0.0", to: "c@1.0.0", kind: "transitive", range: "^1.0.0" },
      { from: "b@1.0.0", to: "c@1.0.0", kind: "transitive", range: "^1.0.0" },
    ],
    cycles: [],
    duplicates: [],
  };

  it("enumerates all shortest paths sorted lexicographically", () => {
    expect(tracePackage(graph, "c")).toEqual({
      packageName: "c",
      versions: ["1.0.0"],
      paths: [
        ["workspace:app", "a@1.0.0", "c@1.0.0"],
        ["workspace:app", "b@1.0.0", "c@1.0.0"],
      ],
    });
    expect(tracePackage(graph, "c", { maxPaths: 1 }).paths).toEqual([
      ["workspace:app", "a@1.0.0", "c@1.0.0"],
    ]);
  });

  it("handles unknown packages, unknown workspaces, and zero maxPaths", () => {
    expect(tracePackage(graph, "missing")).toEqual({
      packageName: "missing",
      versions: [],
      paths: [],
    });
    expect(tracePackage(graph, "c", { workspace: "other" })).toEqual({
      packageName: "c",
      versions: ["1.0.0"],
      paths: [],
    });
    expect(tracePackage(graph, "c", { maxPaths: 0 })).toEqual({
      packageName: "c",
      versions: ["1.0.0"],
      paths: [],
    });
    expect(tracePackage(graph, "c", { workspace: "." }).paths).toHaveLength(2);
  });
});
