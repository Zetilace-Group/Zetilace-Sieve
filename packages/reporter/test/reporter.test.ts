import vm from "node:vm";

import type { PackageUsageRecord, SieveReport } from "@zetilace/sieve-graph";
import {
  escapeHtml,
  renderHtml,
  renderJson,
  renderSarif,
  renderTerminal,
} from "@zetilace/sieve-reporter";
import { describe, expect, it } from "vitest";

function makeReport(options: { extended?: boolean; generatedAt?: string } = {}): SieveReport {
  const extended = options.extended ?? true;
  return {
    schemaVersion: "1.0.0",
    tool: { name: "Zetilace Sieve", version: "0.1.0" },
    ...(options.generatedAt !== undefined ? { generatedAt: options.generatedAt } : {}),
    repository: {
      rootName: "fixture-report",
      lockfile: "pnpm",
      adapters: ["react", "node"],
      offline: true,
    },
    summary: {
      workspaceCount: 2,
      totalNodes: 7,
      directDeclaredCount: 4,
      transitiveCount: 2,
      duplicatePackageCount: 1,
      cycleCount: 1,
      usedCount: 1,
      configOrPluginCount: 1,
      unusedCount: 1,
      phantomCount: 1,
      indeterminateCount: 1,
      ...(extended ? { reachableCount: 1, unreachableCount: 1, impactedCallSiteCount: 2 } : {}),
    },
    graph: {
      lockfile: "pnpm",
      workspaces: [
        {
          name: "web",
          path: ".",
          adapters: ["node", "react"],
          declaredDependencies: { react: "^19.3.1", "lodash-es": "^4.17.21" },
          declaredDevDependencies: { vite: "^7.0.0" },
          declaredPeerDependencies: {},
          declaredOptionalDependencies: {},
        },
        {
          name: "shared",
          path: "packages/shared",
          adapters: ["node"],
          declaredDependencies: { zod: "^4.6.7" },
          declaredDevDependencies: {},
          declaredPeerDependencies: {},
          declaredOptionalDependencies: {},
        },
      ],
      nodes: [
        {
          id: "react@19.3.1",
          name: "react",
          version: "19.3.1",
          isInternal: false,
          isDevOnly: false,
          isOptional: false,
          directInWorkspaces: ["web"],
          minDepth: 1,
        },
        {
          id: "ms@2.1.3",
          name: "ms",
          version: "2.1.3",
          isInternal: false,
          isDevOnly: false,
          isOptional: false,
          directInWorkspaces: [],
          minDepth: 2,
        },
        {
          id: "vite@7.0.0",
          name: "vite",
          version: "7.0.0",
          isInternal: false,
          isDevOnly: true,
          isOptional: false,
          directInWorkspaces: ["web"],
          minDepth: 1,
        },
        {
          id: "lodash-es@4.17.21",
          name: "lodash-es",
          version: "4.17.21",
          isInternal: false,
          isDevOnly: false,
          isOptional: false,
          directInWorkspaces: ["web"],
          minDepth: 1,
        },
        {
          id: "zod@4.6.7",
          name: "zod",
          version: "4.6.7",
          isInternal: false,
          isDevOnly: false,
          isOptional: false,
          directInWorkspaces: ["shared"],
          minDepth: 1,
        },
        {
          id: "@fixture/shared@workspace:packages/shared",
          name: "@fixture/shared",
          version: "workspace:packages/shared",
          isInternal: true,
          isDevOnly: false,
          isOptional: false,
          directInWorkspaces: ["web"],
          minDepth: 1,
        },
        {
          id: "debug@4.4.3",
          name: "debug",
          version: "4.4.3",
          isInternal: false,
          isDevOnly: false,
          isOptional: false,
          directInWorkspaces: [],
          minDepth: 2,
        },
      ],
      edges: [
        { from: "workspace:web", to: "react@19.3.1", kind: "dependencies", range: "^19.3.1" },
        { from: "workspace:web", to: "vite@7.0.0", kind: "devDependencies", range: "^7.0.0" },
        { from: "workspace:web", to: "ms@2.1.3", kind: "transitive" },
      ],
      cycles: [["debug@4.4.3", "ms@2.1.3"]],
      duplicates: [{ name: "ms", versions: ["2.0.0", "2.1.3"] }],
    },
    usage: [
      {
        workspace: "web",
        packageName: "react",
        declaredSections: ["dependencies"],
        resolvedVersions: ["19.3.1"],
        status: "USED",
        runtimeUsed: true,
        typeOnlyUsed: false,
        evidence: [
          {
            file: "src/App.tsx",
            line: 4,
            column: 15,
            specifier: "react",
            resolvedPath: "node_modules/react/index.js",
            importKind: "esm-static",
            boundary: "client",
            proof: "PROVEN",
            adapter: "react",
          },
          {
            file: "src/App.tsx",
            line: 2,
            column: 1,
            specifier: "react/jsx-runtime",
            importKind: "jsx-runtime",
            boundary: "client",
            proof: "ADAPTER",
            adapter: "react",
            note: "JSX syntax present",
          },
        ],
        shortestPaths: [["workspace:web", "react@19.3.1"]],
      },
      {
        workspace: "web",
        packageName: "ms",
        declaredSections: [],
        resolvedVersions: ["2.1.3"],
        status: "PHANTOM",
        runtimeUsed: true,
        typeOnlyUsed: false,
        evidence: [
          {
            file: "src/index.ts",
            line: 7,
            column: 12,
            specifier: "ms",
            importKind: "cjs-require",
            boundary: "client",
            proof: "PROVEN",
            adapter: "react",
          },
        ],
        shortestPaths: [["workspace:web", "ms@2.1.3"]],
      },
      {
        workspace: "web",
        packageName: "vite",
        declaredSections: ["devDependencies"],
        resolvedVersions: ["7.0.0"],
        status: "CONFIG_OR_PLUGIN",
        runtimeUsed: false,
        typeOnlyUsed: false,
        evidence: [
          {
            file: "package.json",
            line: 8,
            column: 20,
            specifier: "vite",
            importKind: "script-bin",
            boundary: "unknown",
            proof: "ADAPTER",
            adapter: "node",
            note: "scripts.dev: vite",
          },
          {
            file: "vite.config.ts",
            line: 1,
            column: 20,
            specifier: "vite",
            importKind: "config-plugin",
            boundary: "unknown",
            proof: "ADAPTER",
            adapter: "react",
            note: "Framework config file",
          },
        ],
        shortestPaths: [["workspace:web", "vite@7.0.0"]],
      },
      {
        workspace: "web",
        packageName: "lodash-es",
        declaredSections: ["dependencies"],
        resolvedVersions: ["4.17.21"],
        status: "UNUSED",
        runtimeUsed: false,
        typeOnlyUsed: false,
        evidence: [],
        shortestPaths: [["workspace:web", "lodash-es@4.17.21"]],
      },
      {
        workspace: "shared",
        packageName: "zod",
        declaredSections: ["dependencies"],
        resolvedVersions: ["4.6.7"],
        status: "INDETERMINATE",
        runtimeUsed: false,
        typeOnlyUsed: false,
        evidence: [],
        shortestPaths: [],
      },
      {
        workspace: "web",
        packageName: "@fixture/shared",
        declaredSections: ["dependencies"],
        resolvedVersions: ["workspace:packages/shared"],
        status: "INTERNAL_WORKSPACE",
        runtimeUsed: true,
        typeOnlyUsed: false,
        evidence: [
          {
            file: "src/App.tsx",
            line: 1,
            column: 1,
            specifier: "@fixture/shared",
            importKind: "esm-static",
            boundary: "client",
            proof: "PROVEN",
            adapter: "react",
          },
        ],
        shortestPaths: [["workspace:web", "@fixture/shared@workspace:packages/shared"]],
      },
    ],
    diagnostics: [
      {
        code: "DYNAMIC_REQUIRE",
        severity: "warning",
        message: "Dynamic require() with a non-literal argument cannot be resolved statically.",
        file: "src/loader.ts",
        line: 9,
        column: 14,
        packageName: "ms",
      },
      {
        code: "PARSE_FALLBACK_FLOW",
        severity: "info",
        message: "Flow syntax detected; parsed with the @babel/parser fallback.",
        file: "src/legacy.js",
      },
    ],
    ...(extended
      ? {
          reachability: [
            {
              advisoryId: "GHSA-test-0001",
              packageName: "ms",
              affectedVersion: "2.1.3",
              vulnerableSymbols: ["parse"],
              status: "REACHABLE" as const,
              entryPoint: "src/index.ts",
              boundary: "client" as const,
              callChain: [
                { file: "src/index.ts", line: 7, symbol: "require" },
                { file: "node_modules/ms/index.js", line: 12, symbol: "parse" },
              ],
              reason: "Call path reaches ms@2.1.3 from src/index.ts.",
            },
            {
              advisoryId: "GHSA-test-0002",
              packageName: "lodash-es",
              affectedVersion: "4.17.21",
              vulnerableSymbols: ["template"],
              status: "UNREACHABLE" as const,
              callChain: [],
              reason: "No call site reaches lodash-es.",
            },
          ],
          impact: [
            {
              packageName: "ms",
              fromVersion: "2.1.3",
              toVersion: "3.0.0",
              symbol: "parse",
              changeKind: "REMOVED" as const,
              affectedUsages: [
                { file: "src/index.ts", line: 7, column: 12 },
                { file: "src/a.ts", line: 2, column: 1 },
              ],
            },
          ],
        }
      : {}),
  };
}

function findUsage(report: SieveReport, packageName: string): PackageUsageRecord {
  const record = report.usage.find((candidate) => candidate.packageName === packageName);
  if (record === undefined) {
    throw new Error(`Missing usage record for ${packageName}`);
  }
  return record;
}

describe("renderJson", () => {
  it("emits canonical sorted JSON with schema 1.0.0 and no volatile timestamp", () => {
    const report = makeReport();
    const json = renderJson(report);
    const parsed = JSON.parse(json) as Record<string, unknown>;

    expect(json.endsWith("\n")).toBe(true);
    expect(parsed["schemaVersion"]).toBe("1.0.0");
    expect(Object.keys(parsed)).toEqual([
      "schemaVersion",
      "tool",
      "repository",
      "summary",
      "graph",
      "usage",
      "diagnostics",
      "reachability",
      "impact",
    ]);
    expect(parsed).not.toHaveProperty("generatedAt");
    expect((parsed["repository"] as { adapters: string[] }).adapters).toEqual(["node", "react"]);

    const canonicalUsage = parsed["usage"] as Array<{
      workspace: string;
      packageName: string;
      evidence: Array<{ file: string; line: number }>;
      shortestPaths: string[][];
    }>;
    expect(canonicalUsage.map((record) => `${record.workspace}:${record.packageName}`)).toEqual([
      "shared:zod",
      "web:@fixture/shared",
      "web:lodash-es",
      "web:ms",
      "web:react",
      "web:vite",
    ]);
    const react = canonicalUsage.find((record) => record.packageName === "react");
    expect(react?.evidence.map((evidence) => evidence.line)).toEqual([2, 4]);

    // Unsorted input normalizes to the same canonical bytes.
    const shuffled = structuredClone(report);
    shuffled.usage.reverse();
    shuffled.diagnostics.reverse();
    shuffled.repository.adapters.reverse();
    const reactRecord = findUsage(shuffled, "react");
    reactRecord.evidence.reverse();
    const impact = shuffled.impact?.[0];
    impact?.affectedUsages.reverse();
    expect(renderJson(shuffled)).toBe(json);
    expect(renderJson(report)).toBe(json);
  });

  it("preserves generatedAt only when deterministic mode is disabled", () => {
    const report = makeReport({ generatedAt: "2026-12-19T00:00:00.000Z" });
    const deterministic = JSON.parse(renderJson(report)) as Record<string, unknown>;
    expect(deterministic).not.toHaveProperty("generatedAt");

    const explicit = JSON.parse(renderJson(report, { deterministic: false })) as Record<
      string,
      unknown
    >;
    expect(explicit["generatedAt"]).toBe("2026-12-19T00:00:00.000Z");
    expect(renderJson(report, { deterministic: false })).toBe(
      renderJson(report, { deterministic: false }),
    );
  });

  it("supports compact deterministic JSON", () => {
    const report = makeReport();
    const compact = renderJson(report, { space: 0 });
    expect(compact).toBe(`${JSON.stringify(JSON.parse(renderJson(report)))}\n`);
  });
});

describe("renderSarif", () => {
  it("emits valid SARIF 2.1.0 with schema-mapped rule levels and deterministic results", () => {
    const report = makeReport();
    const raw = renderSarif(report);
    const log = JSON.parse(raw) as {
      $schema: string;
      version: string;
      runs: Array<{
        tool: {
          driver: {
            name: string;
            version: string;
            rules: Array<{
              id: string;
              name: string;
              defaultConfiguration: { level: string };
            }>;
          };
        };
        properties: Record<string, unknown>;
        results: Array<{
          ruleId: string;
          level: string;
          message: { text: string };
          locations: Array<{
            physicalLocation: {
              artifactLocation: { uri: string };
              region: { startLine: number; startColumn?: number };
            };
          }>;
          properties: Record<string, unknown>;
        }>;
      }>;
    };

    expect(log["$schema"]).toContain("sarif-2.1.0");
    expect(log.version).toBe("2.1.0");
    expect(log.runs).toHaveLength(1);
    const run = log.runs[0];
    expect(run?.tool.driver.name).toBe("Zetilace Sieve");
    expect(run?.tool.driver.version).toBe("0.1.0");
    expect(
      run?.tool.driver.rules.map((rule) => [rule.id, rule.defaultConfiguration.level]),
    ).toEqual([
      ["sieve/phantom-dependency", "error"],
      ["sieve/unused-dependency", "warning"],
      ["sieve/indeterminate-usage", "note"],
      ["sieve/reachable-vulnerability", "error"],
    ]);
    expect(run?.properties["schemaVersion"]).toBe("1.0.0");

    const results = run?.results ?? [];
    expect(results.map((result) => [result.ruleId, result.level])).toEqual([
      ["sieve/indeterminate-usage", "note"],
      ["sieve/phantom-dependency", "error"],
      ["sieve/reachable-vulnerability", "error"],
      ["sieve/unused-dependency", "warning"],
    ]);
    for (const result of results) {
      const location = result.locations[0]?.physicalLocation;
      expect(location?.artifactLocation.uri.length).toBeGreaterThan(0);
      expect(location?.region.startLine).toBeGreaterThanOrEqual(1);
      expect(result.message.text.length).toBeGreaterThan(0);
    }

    const phantom = results.find((result) => result.ruleId === "sieve/phantom-dependency");
    expect(phantom?.locations[0]?.physicalLocation).toMatchObject({
      artifactLocation: { uri: "src/index.ts" },
      region: { startLine: 7, startColumn: 12 },
    });
    expect(phantom?.properties["workspace"]).toBe("web");

    const unused = results.find((result) => result.ruleId === "sieve/unused-dependency");
    expect(unused?.locations[0]?.physicalLocation.artifactLocation.uri).toBe("package.json");

    expect(raw).not.toContain("GHSA-test-0002");
    expect(renderSarif(report)).toBe(raw);

    const shuffled = structuredClone(report);
    shuffled.usage.reverse();
    shuffled.diagnostics.reverse();
    shuffled.reachability?.reverse();
    expect(renderSarif(shuffled)).toBe(raw);
  });

  it("omits unreachable proofs and non-actionable usage statuses from results", () => {
    const report = makeReport();
    const withoutReachable = structuredClone(report);
    if (withoutReachable.reachability !== undefined) {
      withoutReachable.reachability = withoutReachable.reachability.filter(
        (proof) => proof.status !== "REACHABLE",
      );
    }
    const raw = renderSarif(withoutReachable);
    const log = JSON.parse(raw) as { runs: Array<{ results: unknown[] }> };
    expect(log.runs[0]?.results).toHaveLength(3);
    expect(raw).not.toContain('sieve/reachable-vulnerability","level');
    expect(raw).not.toContain("GHSA-test-0002");
  });
});

describe("renderHtml", () => {
  it("renders the Warm Editorial Minimalism structure, tokens, and print CSS offline", () => {
    const html = renderHtml(makeReport());

    for (const token of [
      "#FAF9F5",
      "#F3F0EA",
      "#191919",
      "#5C5A55",
      "#D97757",
      "#E5E0D8",
      "#141413",
      "#2E5A44",
      "#9A5B25",
      "#B4412D",
    ]) {
      expect(html).toContain(token);
    }
    expect(html).toContain('data-theme="light"');
    expect(html).toContain('id="theme-toggle"');
    expect(html).toContain('<span class="section-index">01</span>');
    expect(html).toContain('<span class="section-index">02</span>');
    expect(html).toContain('<span class="section-index">03</span>');
    expect(html).toContain('<span class="section-index">04</span>');
    expect(html).toContain('<span class="section-index">05</span>');
    expect(html).toContain('<span class="section-index">06</span>');
    expect(html).toContain("Executive KPI Ledger");
    expect(html).toContain("Findings Ledger");
    expect(html).toContain("Declared vs Effective Summary");
    expect(html).toContain("Diagnostics &amp; Honest Limits");
    expect(html).toContain("Reachability Proofs");
    expect(html).toContain("Change Impact");
    expect(html).toContain('class="impact-card"');
    expect(html).toContain("impact-status--removed");
    expect(html).toContain("src/index.ts:7:12");
    expect(html).toContain("src/a.ts:2:1");
    expect(html).toContain("Impacted Call Sites");
    expect(html).toContain(
      "Generated locally by Zetilace Sieve · From First Logic to Infinite Scale.",
    );
    expect(html).toContain("github.com/Zetilace-Group/Zetilace-Sieve");
    expect(html).toContain('<details class="proof-details">');
    expect(html).toContain("src/App.tsx:4:15");
    expect(html).toContain("workspace:web → react@19.3.1");
    expect(html).toContain("GHSA-test-0001");
    expect(html).toContain("GHSA-test-0002");
    expect(html).toContain("@media print");
    expect(html).toContain("break-inside: avoid");
    expect(html).toContain("beforeprint");

    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/box-shadow|text-shadow|drop-shadow|gradient|@import/i);
    expect(html.match(/<script\b/gi)).toHaveLength(1);

    const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
    expect(script).toContain("beforeprint");
    expect(() => new vm.Script(script)).not.toThrow();
  });

  it("normalizes shuffled input to byte-identical HTML", () => {
    const report = makeReport();
    const html = renderHtml(report);
    const shuffled = structuredClone(report);
    shuffled.usage.reverse();
    shuffled.diagnostics.reverse();
    shuffled.repository.adapters.reverse();
    shuffled.reachability?.reverse();
    shuffled.impact?.reverse();
    for (const record of shuffled.usage) {
      record.evidence.reverse();
      record.shortestPaths.reverse();
    }
    for (const record of shuffled.impact ?? []) {
      record.affectedUsages.reverse();
    }
    expect(renderHtml(shuffled)).toBe(html);
  });

  it("supports dark theme, escaped titles, and conditional v0.2/v0.3 sections", () => {
    const report = makeReport({ extended: false });
    const html = renderHtml(report, {
      theme: "dark",
      title: '<Custom & "Title">',
    });

    expect(html).toContain('data-theme="dark"');
    expect(html).toContain("&lt;Custom &amp; &quot;Title&quot;&gt;");
    expect(html).not.toContain("<Custom");
    expect(html).not.toContain('<section class="report-section" id="reachability">');
    expect(html).not.toContain('<section class="report-section" id="impact">');
    expect(html).not.toContain("Reachability Proofs");
    expect(html).not.toContain("Change Impact");

    const withExtras = renderHtml(makeReport(), { title: "Release Audit" });
    expect(withExtras).toContain("Release Audit");
    expect(withExtras).toContain('<section class="report-section" id="reachability">');
    expect(withExtras).toContain('<section class="report-section" id="impact">');
  });

  it("renders classified change impact cards and zero-call-site messages", () => {
    const report = makeReport();
    report.impact?.push({
      packageName: "ms",
      fromVersion: "2.1.3",
      toVersion: "3.0.0",
      symbol: "format",
      changeKind: "ADDED",
      affectedUsages: [],
    });
    const html = renderHtml(report);

    expect(html).toContain('<section class="report-section" id="impact">');
    expect(html).toContain("impact-status--removed");
    expect(html).toContain("impact-status--added");
    expect(html).toContain("Affected call sites (2)");
    expect(html).toContain("No affected call sites.");
    expect(html).toContain("ms@2.1.3 → @3.0.0");
    expect(html).not.toMatch(/box-shadow|text-shadow|drop-shadow|gradient|@import/i);
  });

  it("HTML-escapes every dynamic field against XSS injection", () => {
    const report = makeReport();
    report.repository.rootName = '"><script>alert("root")</script>';
    for (const record of report.usage) {
      record.packageName = `${record.packageName}"><script>alert("pkg")</script>`;
      record.workspace = `${record.workspace}<script>alert("ws")</script>`;
      for (const evidence of record.evidence) {
        evidence.file = `${evidence.file}"><img src=x onerror=alert(1)>`;
        evidence.specifier = `</span><script>alert("spec")</script>`;
        evidence.note = "& <b>note</b>";
      }
    }
    const firstDiagnostic = report.diagnostics[0];
    if (firstDiagnostic !== undefined) {
      firstDiagnostic.message = "<script>alert('diag')</script>";
      firstDiagnostic.file = '"><iframe src=javascript:alert(1)>';
    }
    const proof = report.reachability?.[0];
    if (proof !== undefined) {
      proof.reason = "<script>alert('reach')</script>";
      proof.packageName = "<img src=x onerror=alert(2)>";
    }
    const impact = report.impact?.[0];
    if (impact !== undefined) {
      impact.symbol = "</td><script>alert('impact')</script>";
      impact.packageName = "<svg onload=alert(3)>";
      const firstUsage = impact.affectedUsages[0];
      if (firstUsage !== undefined) {
        firstUsage.file = '"><img src=x onerror=alert(3)>';
      }
    }

    const html = renderHtml(report);

    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<svg onload");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<svg onload");
    expect(html).toContain("&lt;svg onload=alert(3)&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(3)&gt;");
    expect(html).not.toContain("<b>note</b>");
    expect(html).not.toContain("</span><script");
    expect(html.match(/<script\b/gi)).toHaveLength(1);
    expect(html).toContain("&lt;script&gt;alert(&#39;diag&#39;)&lt;/script&gt;");
    expect(html).toContain("&lt;script&gt;alert(&quot;ws&quot;)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&amp; &lt;b&gt;note&lt;/b&gt;");
    expect(escapeHtml(`<a href="'">&`)).toBe("&lt;a href=&quot;&#39;&quot;&gt;&amp;");
  });
});

describe("renderTerminal", () => {
  it("renders a calm, deterministic summary without ANSI when color is disabled", () => {
    const report = makeReport();
    const output = renderTerminal(report, { noColor: true });

    expect(output).not.toContain("\u001b");
    expect(output.endsWith("\n")).toBe(true);
    expect(output).toContain("Zetilace Sieve v0.1.0");
    expect(output).toContain("schema 1.0.0");
    expect(output).toContain("Summary");
    expect(output).toContain("Usage");
    expect(output).toContain("PHANTOM");
    expect(output).toContain("UNUSED");
    expect(output).toContain("INDETERMINATE");
    expect(output).toContain("Attention");
    expect(output).toContain("src/index.ts:7:12");
    expect(output).toContain("Reachability");
    expect(output).toContain("GHSA-test-0001");
    expect(output).toContain("GHSA-test-0002");
    expect(output).toContain("client boundary");
    expect(output).toContain("src/index.ts:7");
    expect(output).toContain("node_modules/ms/index.js:12");
    expect(output).toContain("No call site reaches lodash-es.");
    expect(output).toContain("Change Impact");
    expect(renderTerminal(report, { noColor: true })).toBe(output);

    const truncated = renderTerminal(report, { noColor: true, maxFindings: 1 });
    expect(truncated).toContain("... and 2 more");

    const stripped = structuredClone(report);
    const phantom = findUsage(stripped, "ms");
    phantom.packageName = "safe\u001b[31mname";
    const safeOutput = renderTerminal(stripped, { noColor: true });
    expect(safeOutput).not.toContain("\u001b");
    expect(safeOutput).toContain("safe [31mname");
  });

  it("respects NO_COLOR, --no-color, and explicit color options", () => {
    const report = makeReport();
    const originalNoColor = process.env["NO_COLOR"];
    const originalArgv = [...process.argv];
    try {
      delete process.env["NO_COLOR"];
      process.argv = originalArgv.filter((arg) => arg !== "--no-color");

      const colored = renderTerminal(report, { color: true });
      expect(colored).toContain("\u001b[");
      expect(renderTerminal(report, { color: false })).not.toContain("\u001b");

      process.env["NO_COLOR"] = "1";
      expect(renderTerminal(report, { color: true })).not.toContain("\u001b");

      delete process.env["NO_COLOR"];
      process.argv = [...originalArgv, "--no-color"];
      expect(renderTerminal(report, { color: true })).not.toContain("\u001b");
    } finally {
      process.argv = originalArgv;
      if (originalNoColor === undefined) {
        delete process.env["NO_COLOR"];
      } else {
        process.env["NO_COLOR"] = originalNoColor;
      }
    }
  });
});

describe("schema validation", () => {
  it("rejects unsupported report schema versions across all renderers", () => {
    const invalid = { ...makeReport(), schemaVersion: "2.0.0" } as unknown as SieveReport;

    expect(() => renderJson(invalid)).toThrow(/expected "1\.0\.0"/);
    expect(() => renderSarif(invalid)).toThrow(/expected "1\.0\.0"/);
    expect(() => renderHtml(invalid)).toThrow(/expected "1\.0\.0"/);
    expect(() => renderTerminal(invalid, { noColor: true })).toThrow(/expected "1\.0\.0"/);
  });
});
