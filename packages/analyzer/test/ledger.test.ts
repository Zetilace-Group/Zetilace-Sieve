import type { UsageObservation } from "@zetilace/sieve-analyzer";
import { buildUsageLedger } from "@zetilace/sieve-analyzer";
import type {
  DependencyEdge,
  DependencyGraph,
  DependencyNode,
  DiagnosticRecord,
  WorkspaceInfo,
} from "@zetilace/sieve-graph";
import { buildDependencyGraph } from "@zetilace/sieve-graph";
import { describe, expect, it } from "vitest";

import { expectCanonicalUsage, fixtureDir, requireRecord } from "./helpers.js";

function makeWorkspace(
  name: string,
  workspacePath: string,
  sections: Partial<
    Pick<
      WorkspaceInfo,
      | "declaredDependencies"
      | "declaredDevDependencies"
      | "declaredPeerDependencies"
      | "declaredOptionalDependencies"
    >
  > = {},
): WorkspaceInfo {
  return {
    name,
    path: workspacePath,
    adapters: ["node"],
    declaredDependencies: sections.declaredDependencies ?? {},
    declaredDevDependencies: sections.declaredDevDependencies ?? {},
    declaredPeerDependencies: sections.declaredPeerDependencies ?? {},
    declaredOptionalDependencies: sections.declaredOptionalDependencies ?? {},
  };
}

function makeNode(
  name: string,
  version: string,
  options: { internal?: boolean; directInWorkspaces?: string[] } = {},
): DependencyNode {
  return {
    id: `${name}@${version}`,
    name,
    version,
    isInternal: options.internal ?? false,
    isDevOnly: false,
    isOptional: false,
    directInWorkspaces: options.directInWorkspaces ?? ["app"],
    minDepth: 1,
  };
}

function makeEdge(
  from: string,
  to: string,
  kind: DependencyEdge["kind"] = "dependencies",
): DependencyEdge {
  return { from, to, kind };
}

function syntheticGraph(): DependencyGraph {
  const app = makeWorkspace("app", ".", {
    declaredDependencies: {
      "used-pkg": "^1.0.0",
      "type-pkg": "^1.0.0",
      "config-pkg": "^1.0.0",
      "unused-pkg": "^1.0.0",
      "dual-pkg": "^1.0.0",
      "@scope/lib": "workspace:*",
    },
    declaredDevDependencies: { "dual-pkg": "^1.0.0", "dev-pkg": "^1.0.0" },
    declaredOptionalDependencies: { "optional-pkg": "^1.0.0" },
  });
  const lib = makeWorkspace("@scope/lib", "packages/lib", {
    declaredDependencies: { "lib-unused": "^1.0.0" },
  });
  const nodeNames = [
    "used-pkg",
    "type-pkg",
    "config-pkg",
    "unused-pkg",
    "dual-pkg",
    "dev-pkg",
    "optional-pkg",
    "phantom-pkg",
  ];
  const nodes: DependencyNode[] = nodeNames.map((name) => makeNode(name, "1.0.0"));
  nodes.push(makeNode("@scope/lib", "workspace:packages/lib", { internal: true }));
  nodes.push(makeNode("lib-unused", "1.0.0", { directInWorkspaces: ["@scope/lib"] }));

  const edges: DependencyEdge[] = [
    makeEdge("workspace:app", "used-pkg@1.0.0"),
    makeEdge("workspace:app", "type-pkg@1.0.0"),
    makeEdge("workspace:app", "config-pkg@1.0.0"),
    makeEdge("workspace:app", "unused-pkg@1.0.0"),
    makeEdge("workspace:app", "dual-pkg@1.0.0"),
    makeEdge("workspace:app", "dev-pkg@1.0.0", "devDependencies"),
    makeEdge("workspace:app", "optional-pkg@1.0.0", "optionalDependencies"),
    makeEdge("workspace:app", "phantom-pkg@1.0.0"),
    makeEdge("workspace:app", "@scope/lib@workspace:packages/lib"),
    makeEdge("workspace:@scope/lib", "lib-unused@1.0.0"),
  ];

  return {
    lockfile: "pnpm",
    workspaces: [app, lib],
    nodes,
    edges,
    cycles: [],
    duplicates: [],
  };
}

function observation(
  overrides: Partial<UsageObservation> &
    Pick<UsageObservation, "packageName" | "specifier" | "file" | "line">,
): UsageObservation {
  return {
    workspace: "app",
    column: 1,
    importKind: "esm-static",
    boundary: "unknown",
    proof: "PROVEN",
    adapter: "node",
    ...overrides,
  };
}

describe("buildUsageLedger", () => {
  it("classifies USED, type-only, CONFIG_OR_PLUGIN, PHANTOM, INTERNAL_WORKSPACE, and INDETERMINATE", () => {
    const graph = syntheticGraph();
    const observations: UsageObservation[] = [
      observation({
        packageName: "used-pkg",
        specifier: "used-pkg",
        file: "src/a.ts",
        line: 10,
        column: 2,
        importKind: "cjs-require",
      }),
      observation({
        packageName: "used-pkg",
        specifier: "used-pkg/sub",
        file: "src/b.ts",
        line: 5,
        column: 2,
        boundary: "server",
      }),
      observation({
        packageName: "used-pkg",
        specifier: "used-pkg/sub",
        file: "src/a.ts",
        line: 20,
        column: 3,
        boundary: "server",
      }),
      // Exact duplicate observation must be deduplicated in evidence.
      observation({
        packageName: "used-pkg",
        specifier: "used-pkg/sub",
        file: "src/a.ts",
        line: 20,
        column: 3,
        boundary: "server",
      }),
      observation({
        packageName: "type-pkg",
        specifier: "type-pkg",
        file: "src/types.ts",
        line: 1,
        column: 30,
        importKind: "type-only",
      }),
      observation({
        packageName: "config-pkg",
        specifier: "config-pkg",
        file: "vite.config.ts",
        line: 1,
        column: 20,
        importKind: "config-plugin",
        proof: "ADAPTER",
        adapter: "react",
      }),
      observation({
        packageName: "phantom-pkg",
        specifier: "phantom-pkg",
        file: "src/phantom.ts",
        line: 1,
        column: 10,
      }),
      observation({
        packageName: "extra-phantom",
        specifier: "extra-phantom",
        file: "src/phantom.ts",
        line: 2,
        column: 10,
      }),
      observation({
        packageName: "@scope/lib",
        specifier: "@scope/lib",
        file: "src/internal.ts",
        line: 1,
        column: 10,
        resolvedPath: "packages/lib",
      }),
      // Observations for unknown workspaces are ignored.
      observation({
        workspace: "ghost",
        packageName: "ghost-pkg",
        specifier: "ghost-pkg",
        file: "src/ghost.ts",
        line: 1,
        column: 1,
      }),
    ];

    const diagnostics: DiagnosticRecord[] = [
      {
        code: "DYNAMIC_REQUIRE",
        severity: "warning",
        message: "Dynamic require() cannot be resolved statically.",
        file: "src/dynamic.js",
        line: 3,
        column: 10,
      },
      {
        code: "PARSE_FALLBACK_FLOW",
        severity: "info",
        message: "Flow fallback used.",
        file: "src/flow.js",
      },
      {
        code: "UNRESOLVED_SPECIFIER",
        severity: "warning",
        message: "Unable to resolve module specifier.",
        file: "packages/lib/src/index.ts",
        line: 1,
        column: 1,
      },
    ];

    const usage = buildUsageLedger({ graph, observations, diagnostics });
    expectCanonicalUsage(usage);

    expect(usage.map((record) => `${record.workspace}:${record.packageName}`)).toEqual([
      "@scope/lib:lib-unused",
      "app:@scope/lib",
      "app:config-pkg",
      "app:dev-pkg",
      "app:dual-pkg",
      "app:extra-phantom",
      "app:optional-pkg",
      "app:phantom-pkg",
      "app:type-pkg",
      "app:unused-pkg",
      "app:used-pkg",
    ]);

    const used = requireRecord(usage, "app", "used-pkg");
    expect(used.status).toBe("USED");
    expect(used.runtimeUsed).toBe(true);
    expect(used.typeOnlyUsed).toBe(false);
    expect(used.declaredSections).toEqual(["dependencies"]);
    expect(used.resolvedVersions).toEqual(["1.0.0"]);
    expect(used.shortestPaths).toEqual([["workspace:app", "used-pkg@1.0.0"]]);
    expect(used.evidence.map((item) => `${item.file}:${item.line}`)).toEqual([
      "src/a.ts:10",
      "src/a.ts:20",
      "src/b.ts:5",
    ]);
    expect(used.evidence[1]).toMatchObject({
      specifier: "used-pkg/sub",
      boundary: "server",
      proof: "PROVEN",
      adapter: "node",
    });

    const typeOnly = requireRecord(usage, "app", "type-pkg");
    expect(typeOnly.status).toBe("USED");
    expect(typeOnly.runtimeUsed).toBe(false);
    expect(typeOnly.typeOnlyUsed).toBe(true);
    expect(typeOnly.evidence[0]?.importKind).toBe("type-only");

    const config = requireRecord(usage, "app", "config-pkg");
    expect(config.status).toBe("CONFIG_OR_PLUGIN");
    expect(config.runtimeUsed).toBe(false);
    expect(config.typeOnlyUsed).toBe(false);
    expect(config.evidence[0]).toMatchObject({
      importKind: "config-plugin",
      proof: "ADAPTER",
      adapter: "react",
    });

    const phantom = requireRecord(usage, "app", "phantom-pkg");
    expect(phantom.status).toBe("PHANTOM");
    expect(phantom.declaredSections).toEqual([]);
    expect(phantom.resolvedVersions).toEqual(["1.0.0"]);

    const extraPhantom = requireRecord(usage, "app", "extra-phantom");
    expect(extraPhantom.status).toBe("PHANTOM");
    expect(extraPhantom.declaredSections).toEqual([]);
    expect(extraPhantom.shortestPaths).toEqual([]);
    expect(extraPhantom.resolvedVersions).toEqual([]);

    const internal = requireRecord(usage, "app", "@scope/lib");
    expect(internal.status).toBe("INTERNAL_WORKSPACE");
    expect(internal.runtimeUsed).toBe(true);
    expect(internal.resolvedVersions).toEqual(["workspace:packages/lib"]);
    expect(internal.shortestPaths).toEqual([
      ["workspace:app", "@scope/lib@workspace:packages/lib"],
    ]);
    expect(internal.evidence[0]?.resolvedPath).toBe("packages/lib");

    // Workspace-scoped ambiguity: app has DYNAMIC_REQUIRE, lib only has a
    // non-ambiguous UNRESOLVED_SPECIFIER diagnostic.
    for (const packageName of ["unused-pkg", "dual-pkg", "dev-pkg", "optional-pkg"]) {
      const record = requireRecord(usage, "app", packageName);
      expect(record.status, packageName).toBe("INDETERMINATE");
      expect(record.evidence).toEqual([]);
    }
    const dual = requireRecord(usage, "app", "dual-pkg");
    expect(dual.declaredSections).toEqual(["dependencies", "devDependencies"]);
    const optional = requireRecord(usage, "app", "optional-pkg");
    expect(optional.declaredSections).toEqual(["optionalDependencies"]);
    expect(requireRecord(usage, "app", "dev-pkg").declaredSections).toEqual(["devDependencies"]);
    expect(requireRecord(usage, "@scope/lib", "lib-unused").status).toBe("UNUSED");
  });

  it("reports INDETERMINATE for explicit indeterminate evidence and for workspace-wide ambiguity", () => {
    const graph = syntheticGraph();
    const indeterminateEvidence = buildUsageLedger({
      graph,
      observations: [
        observation({
          packageName: "unused-pkg",
          specifier: "unused-pkg",
          file: "src/unused.ts",
          line: 1,
          proof: "INDETERMINATE",
        }),
      ],
    });
    const record = requireRecord(indeterminateEvidence, "app", "unused-pkg");
    expect(record.status).toBe("INDETERMINATE");
    expect(record.evidence).toHaveLength(1);
    expect(record.evidence[0]?.proof).toBe("INDETERMINATE");

    const ambiguous = buildUsageLedger({
      graph,
      observations: [],
      diagnostics: [
        {
          code: "EVAL_USAGE",
          severity: "warning",
          message: "Dynamic code execution via eval().",
        },
      ],
    });
    expect(requireRecord(ambiguous, "app", "unused-pkg").status).toBe("INDETERMINATE");
    expect(requireRecord(ambiguous, "@scope/lib", "lib-unused").status).toBe("INDETERMINATE");
  });

  it("leaves unused declarations UNUSED when no dynamic ambiguity exists", () => {
    const usage = buildUsageLedger({ graph: syntheticGraph(), observations: [] });
    expect(usage.map((record) => record.packageName)).not.toContain("phantom-pkg");
    expect(requireRecord(usage, "app", "unused-pkg").status).toBe("UNUSED");
    expect(requireRecord(usage, "app", "dual-pkg").status).toBe("UNUSED");
    expect(requireRecord(usage, "@scope/lib", "lib-unused").status).toBe("UNUSED");
  });

  it("computes version-canonical shortest paths from the real pnpm monorepo graph", () => {
    const rootDir = fixtureDir("pnpm-monorepo");
    const { graph } = buildDependencyGraph(rootDir);
    const observations: UsageObservation[] = [
      observation({
        workspace: "@fixture/web",
        packageName: "@fixture/shared",
        specifier: "@fixture/shared",
        file: "apps/web/src/main.ts",
        line: 1,
        column: 45,
        resolvedPath: "packages/shared",
      }),
      observation({
        workspace: "@fixture/web",
        packageName: "ms",
        specifier: "ms",
        file: "apps/web/src/main.ts",
        line: 2,
        column: 16,
      }),
    ];

    const usage = buildUsageLedger({ graph, observations });
    expectCanonicalUsage(usage);

    const internal = requireRecord(usage, "@fixture/web", "@fixture/shared");
    expect(internal.status).toBe("INTERNAL_WORKSPACE");
    expect(internal.resolvedVersions).toEqual(["workspace:packages/shared"]);
    expect(internal.shortestPaths).toEqual([
      ["workspace:@fixture/web", "@fixture/shared@workspace:packages/shared"],
    ]);

    const ms = requireRecord(usage, "@fixture/web", "ms");
    expect(ms.status).toBe("USED");
    expect(ms.resolvedVersions).toEqual(["2.0.0", "2.1.3"]);
    expect(ms.shortestPaths).toEqual([
      ["workspace:@fixture/web", "@fixture/shared@workspace:packages/shared", "ms@2.0.0"],
      ["workspace:@fixture/web", "ms@2.1.3"],
    ]);

    const capped = buildUsageLedger({ graph, observations, maxPathsPerPackage: 0 });
    const cappedMs = requireRecord(capped, "@fixture/web", "ms");
    expect(cappedMs.shortestPaths).toEqual([]);
    expect(cappedMs.resolvedVersions).toEqual([]);
    expect(cappedMs.status).toBe("USED");
  });
});
