import fs from "node:fs";
import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { importOsvSnapshot } from "@zetilace/sieve-intel";
import { afterAll, describe, expect, it, vi } from "vitest";

import {
  createSieveMcpServer,
  createWorkspaceContext,
  MCP_VERSION,
  resolveContainedPath,
  TOOL_NAMES,
} from "../src/index.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const TEMP_ROOT = fs.mkdtempSync(path.join(REPO_ROOT, ".tmp-mcp-test-"));

afterAll(() => {
  fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
});

interface TextResultShape {
  isError?: boolean;
  content?: Array<{ type?: string; text?: string }>;
}

function resultText(result: unknown): string {
  const typed = result as TextResultShape;
  const block = typed.content?.[0];
  if (block === undefined || block.type !== "text" || typeof block.text !== "string") {
    throw new Error("Expected a text content block from MCP tool result.");
  }
  return block.text;
}

function resultIsError(result: unknown): boolean {
  return (result as TextResultShape).isError === true;
}

async function connectTestServer(rootDir: string): Promise<{
  client: Client;
  server: ReturnType<typeof createSieveMcpServer>["server"];
  close: () => Promise<void>;
}> {
  const { server } = createSieveMcpServer({ workspaceRoot: rootDir });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "sieve-mcp-test-client", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    server,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

async function callText(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: args });
  return { text: resultText(result), isError: resultIsError(result) };
}

describe("sieve MCP server", () => {
  it("lists all five read-only tools with strict JSON schemas", async () => {
    const connection = await connectTestServer(path.join(REPO_ROOT, "fixtures/node-basic"));
    try {
      const listing = await connection.client.listTools();
      expect(listing.tools.map((tool) => tool.name)).toEqual([...TOOL_NAMES]);

      for (const tool of listing.tools) {
        expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
        expect(tool.annotations?.destructiveHint, tool.name).toBe(false);
        expect(tool.annotations?.idempotentHint, tool.name).toBe(true);
        expect(tool.annotations?.openWorldHint, tool.name).toBe(false);
        expect(tool.description, tool.name).toBeTruthy();
      }

      const byName = new Map(listing.tools.map((tool) => [tool.name, tool]));
      const scanSchema = byName.get("sieve_scan")?.inputSchema as Record<string, unknown>;
      expect(scanSchema["type"]).toBe("object");
      expect(scanSchema["additionalProperties"]).toBe(false);
      expect(Object.keys(scanSchema["properties"] as object).sort()).toEqual(
        ["adapter", "cacheDir", "offline", "path"].sort(),
      );

      const traceSchema = byName.get("sieve_trace")?.inputSchema as Record<string, unknown>;
      expect(traceSchema["required"]).toContain("packageName");
      expect(traceSchema["additionalProperties"]).toBe(false);

      const unusedSchema = byName.get("sieve_unused")?.inputSchema as Record<string, unknown>;
      expect(Object.keys(unusedSchema["properties"] as object).sort()).toEqual([
        "includeDev",
        "path",
      ]);

      const reachSchema = byName.get("sieve_reachability")?.inputSchema as Record<string, unknown>;
      expect(reachSchema["additionalProperties"]).toBe(false);
      expect(Object.keys(reachSchema["properties"] as object).sort()).toEqual(
        ["adapter", "advisory", "cacheDir", "offline", "path"].sort(),
      );

      const impactSchema = byName.get("sieve_impact")?.inputSchema as Record<string, unknown>;
      expect(impactSchema["required"]).toEqual(
        expect.arrayContaining(["packageName", "from", "to"]),
      );
      expect(impactSchema["additionalProperties"]).toBe(false);
    } finally {
      await connection.close();
    }
  });

  it("keeps the core CLI package isolated from the MCP server", () => {
    const cliDir = path.join(REPO_ROOT, "packages/cli");
    const cliManifest = JSON.parse(fs.readFileSync(path.join(cliDir, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    for (const section of [
      cliManifest.dependencies,
      cliManifest.devDependencies,
      cliManifest.optionalDependencies,
      cliManifest.peerDependencies,
    ]) {
      expect(section?.["@zetilace/sieve-mcp"]).toBeUndefined();
    }

    const mcpManifest = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "packages/mcp/package.json"), "utf8"),
    ) as {
      dependencies?: Record<string, string>;
    };
    expect(mcpManifest.dependencies?.["@zetilace/sieve"]).toBeUndefined();

    const cliSourceFiles: string[] = [];
    const walkSource = (directory: string): void => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          walkSource(fullPath);
        } else if (entry.name.endsWith(".ts")) {
          cliSourceFiles.push(fullPath);
        }
      }
    };
    walkSource(path.join(cliDir, "src"));
    expect(cliSourceFiles.length).toBeGreaterThan(0);
    for (const sourceFile of cliSourceFiles) {
      const sourceText = fs.readFileSync(sourceFile, "utf8");
      expect(sourceText).not.toContain("@zetilace/sieve-mcp");
      expect(sourceText).not.toContain("@modelcontextprotocol/sdk");
    }
  });

  it("rejects missing, invalid, and unknown tool arguments", async () => {
    const connection = await connectTestServer(path.join(REPO_ROOT, "fixtures/node-basic"));
    try {
      const missing = await callText(connection.client, "sieve_trace", { path: "." });
      expect(missing.isError).toBe(true);
      expect(missing.text).toMatch(/Input validation error|packageName/i);

      const unknownKey = await callText(connection.client, "sieve_unused", {
        path: ".",
        bogus: true,
      });
      expect(unknownKey.isError).toBe(true);
      expect(unknownKey.text).toMatch(/Unrecognized key|additional|Invalid/i);

      const invalidMaxPaths = await callText(connection.client, "sieve_trace", {
        packageName: "debug",
        maxPaths: 0,
      });
      expect(invalidMaxPaths.isError).toBe(true);
      expect(invalidMaxPaths.text).toMatch(/Input validation|greater than|1|Invalid/i);

      const invalidAdapter = await callText(connection.client, "sieve_scan", {
        adapter: "angular",
      });
      expect(invalidAdapter.isError).toBe(true);
      expect(invalidAdapter.text).toMatch(/Input validation|Invalid option|adapter/i);

      const invalidImpact = await callText(connection.client, "sieve_impact", {
        packageName: "report-kit",
        from: "../from",
        to: "to",
      });
      expect(invalidImpact.isError).toBe(true);
      expect(invalidImpact.text).toMatch(/traversal|Path/i);
    } finally {
      await connection.close();
    }
  });

  it("returns deterministic JSON for scan, trace, and unused tools", async () => {
    const fixtureRoot = path.join(REPO_ROOT, "fixtures/node-basic");
    const connection = await connectTestServer(fixtureRoot);
    try {
      const scanFirst = await callText(connection.client, "sieve_scan", {
        path: ".",
        offline: true,
      });
      expect(scanFirst.isError).toBe(false);
      const scanSecond = await callText(connection.client, "sieve_scan", {
        path: ".",
        offline: true,
      });
      expect(scanFirst.text).toBe(scanSecond.text);
      const scanReport = JSON.parse(scanFirst.text) as {
        schemaVersion: string;
        generatedAt?: string;
        repository: { rootName: string; offline: boolean };
        summary: { workspaceCount: number; unusedCount: number; phantomCount: number };
      };
      expect(scanReport.schemaVersion).toBe("1.0.0");
      expect(scanReport.generatedAt).toBeUndefined();
      expect(scanReport.repository).toMatchObject({
        rootName: "node-basic-fixture",
        offline: true,
      });
      expect(scanReport.summary.phantomCount).toBe(1);
      expect(scanFirst.text).not.toContain(REPO_ROOT);
      expect(scanFirst.text).not.toContain(fixtureRoot);

      const traceFirst = await callText(connection.client, "sieve_trace", {
        packageName: "debug",
        maxPaths: 3,
      });
      expect(traceFirst.isError).toBe(false);
      const traceSecond = await callText(connection.client, "sieve_trace", {
        packageName: "debug",
        maxPaths: 3,
      });
      expect(traceFirst.text).toBe(traceSecond.text);
      const traced = JSON.parse(traceFirst.text) as {
        packageName: string;
        versions: string[];
        paths: string[][];
        usages: Array<{ packageName: string; status: string }>;
        repository: { rootName: string; offline: boolean };
      };
      expect(traced.packageName).toBe("debug");
      expect(traced.versions).toContain("4.4.3");
      expect(traced.paths.length).toBeGreaterThan(0);
      expect(traced.usages.some((usage) => usage.packageName === "debug")).toBe(true);
      expect(traced.repository).toMatchObject({ rootName: "node-basic-fixture", offline: true });
      expect(traceFirst.text).not.toContain(fixtureRoot);

      const unusedWithDevFirst = await callText(connection.client, "sieve_unused", {
        includeDev: true,
      });
      expect(unusedWithDevFirst.isError).toBe(false);
      const unusedWithDevSecond = await callText(connection.client, "sieve_unused", {
        includeDev: true,
      });
      expect(unusedWithDevFirst.text).toBe(unusedWithDevSecond.text);
      const unusedPayload = JSON.parse(unusedWithDevFirst.text) as {
        includeDev: boolean;
        findings: Array<{ packageName: string; status: string }>;
      };
      expect(unusedPayload.includeDev).toBe(true);
      expect(
        unusedPayload.findings.some(
          (finding) => finding.packageName === "es5-ext" && finding.status === "INDETERMINATE",
        ),
      ).toBe(true);
      expect(unusedWithDevFirst.text).not.toContain(fixtureRoot);
    } finally {
      await connection.close();
    }
  });

  it("returns deterministic reachability proofs using a contained offline cache", async () => {
    const repoDir = path.join(TEMP_ROOT, "reachability-repo");
    fs.cpSync(path.join(REPO_ROOT, "fixtures/reachability-app"), repoDir, { recursive: true });
    const cacheDir = path.join(repoDir, ".sieve");
    await importOsvSnapshot(
      path.join(REPO_ROOT, "fixtures/reachability-app/osv-snapshot"),
      path.join(cacheDir, "intel.sqlite"),
    );

    const connection = await connectTestServer(repoDir);
    try {
      const first = await callText(connection.client, "sieve_reachability", {
        path: ".",
        cacheDir: ".sieve",
        offline: true,
      });
      expect(first.isError).toBe(false);
      const second = await callText(connection.client, "sieve_reachability", {
        path: ".",
        cacheDir: ".sieve",
        offline: true,
      });
      expect(first.text).toBe(second.text);
      const report = JSON.parse(first.text) as {
        schemaVersion: string;
        generatedAt?: string;
        summary: { reachableCount: number; unreachableCount: number };
        reachability: Array<{ advisoryId: string; status: string }>;
      };
      expect(report.schemaVersion).toBe("1.0.0");
      expect(report.generatedAt).toBeUndefined();
      expect(report.summary).toMatchObject({ reachableCount: 3, unreachableCount: 1 });
      expect(report.reachability).toHaveLength(5);
      expect(report.reachability.map((proof) => proof.advisoryId)).toContain("OSV-REACH-0003");
      expect(first.text).not.toContain(repoDir);
      expect(first.text).not.toContain(REPO_ROOT);
    } finally {
      await connection.close();
    }
  });

  it("returns deterministic impact records for local .d.ts surfaces", async () => {
    const fixtureRoot = path.join(REPO_ROOT, "fixtures/impact-dts");
    const connection = await connectTestServer(fixtureRoot);
    try {
      const args = {
        packageName: "report-kit",
        from: "from",
        to: "to",
        path: "app",
        offline: true,
      };
      const first = await callText(connection.client, "sieve_impact", args);
      expect(first.isError).toBe(false);
      const second = await callText(connection.client, "sieve_impact", args);
      expect(first.text).toBe(second.text);
      const report = JSON.parse(first.text) as {
        schemaVersion: string;
        generatedAt?: string;
        summary: { impactedCallSiteCount: number };
        impact: Array<{
          symbol: string;
          changeKind: string;
          affectedUsages: Array<{ file: string; line: number; column: number }>;
        }>;
      };
      expect(report.schemaVersion).toBe("1.0.0");
      expect(report.generatedAt).toBeUndefined();
      expect(report.summary.impactedCallSiteCount).toBe(7);
      expect(report.impact.map((record) => `${record.changeKind}:${record.symbol}`)).toEqual([
        "TYPE_INCOMPATIBLE:ReportOptions",
        "REMOVED:Reporter.legacyFormat",
        "SIGNATURE_CHANGED:createClient",
        "REMOVED:legacyExport",
        "ADDED:streamReport",
        "REMOVED:unusedBreaking",
      ]);
      expect(first.text).not.toContain(fixtureRoot);
    } finally {
      await connection.close();
    }
  });

  it("contains all tool paths inside the configured workspace root", async () => {
    const root = path.join(TEMP_ROOT, "contained-root");
    const outside = path.join(TEMP_ROOT, "outside-project");
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ name: "contained-fixture", version: "1.0.0" }),
    );
    fs.writeFileSync(
      path.join(outside, "package.json"),
      JSON.stringify({ name: "outside-fixture", version: "1.0.0" }),
    );
    fs.symlinkSync(outside, path.join(root, "escape-link"), "dir");

    const context = createWorkspaceContext(root);
    expect(resolveContainedPath(context, ".")).toBe(fs.realpathSync(root));

    const connection = await connectTestServer(root);
    try {
      const traversal = await callText(connection.client, "sieve_scan", {
        path: "../outside-project",
      });
      expect(traversal.isError).toBe(true);
      expect(traversal.text).toMatch(/traversal|escapes|Invalid/i);

      const absolute = await callText(connection.client, "sieve_scan", {
        path: outside,
      });
      expect(absolute.isError).toBe(true);
      expect(absolute.text).toMatch(/relative|escapes|Invalid/i);

      const symlinkEscape = await callText(connection.client, "sieve_scan", {
        path: "escape-link",
      });
      expect(symlinkEscape.isError).toBe(true);
      expect(symlinkEscape.text).toMatch(/escapes configured workspace root/i);

      const nestedTraversal = await callText(connection.client, "sieve_impact", {
        packageName: "report-kit",
        from: "from/../../outside-project",
        to: "to",
        path: ".",
      });
      expect(nestedTraversal.isError).toBe(true);
      expect(nestedTraversal.text).toMatch(/traversal|escapes|Invalid/i);

      expect(MCP_VERSION).toMatch(/^\d+\.\d+\.\d+/);
    } finally {
      await connection.close();
    }
  });
});
