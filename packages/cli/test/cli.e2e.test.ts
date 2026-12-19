import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const CLI_ENTRY = path.join(REPO_ROOT, "packages/cli/dist/index.js");
const DIST_ARTIFACTS = [
  CLI_ENTRY,
  path.join(REPO_ROOT, "packages/graph/dist/index.js"),
  path.join(REPO_ROOT, "packages/analyzer/dist/index.js"),
  path.join(REPO_ROOT, "packages/intel/dist/index.js"),
  path.join(REPO_ROOT, "packages/reachability/dist/index.js"),
  path.join(REPO_ROOT, "packages/impact/dist/index.js"),
  path.join(REPO_ROOT, "packages/reporter/dist/index.js"),
];

const FIXTURES = ["node-basic", "react-vite", "nextjs-app", "expo-rn", "pnpm-monorepo"] as const;
type FixtureName = (typeof FIXTURES)[number];

const EXPECTED: Record<
  FixtureName,
  {
    rootName: string;
    lockfile: string;
    adapters: string[];
    counts: Record<string, number>;
  }
> = {
  "node-basic": {
    rootName: "node-basic-fixture",
    lockfile: "npm",
    adapters: ["node"],
    counts: {
      usedCount: 2,
      configOrPluginCount: 1,
      unusedCount: 0,
      phantomCount: 1,
      indeterminateCount: 1,
    },
  },
  "react-vite": {
    rootName: "react-vite-fixture",
    lockfile: "pnpm",
    adapters: ["node", "react"],
    counts: {
      usedCount: 4,
      configOrPluginCount: 3,
      unusedCount: 3,
      phantomCount: 0,
      indeterminateCount: 0,
    },
  },
  "nextjs-app": {
    rootName: "nextjs-app-fixture",
    lockfile: "yarn-berry",
    adapters: ["next", "node"],
    counts: {
      usedCount: 3,
      configOrPluginCount: 3,
      unusedCount: 3,
      phantomCount: 0,
      indeterminateCount: 0,
    },
  },
  "expo-rn": {
    rootName: "expo-rn-fixture",
    lockfile: "bun-text",
    adapters: ["expo", "node"],
    counts: {
      usedCount: 4,
      configOrPluginCount: 5,
      unusedCount: 1,
      phantomCount: 0,
      indeterminateCount: 0,
    },
  },
  "pnpm-monorepo": {
    rootName: "pnpm-monorepo-fixture",
    lockfile: "pnpm",
    adapters: ["node"],
    counts: {
      usedCount: 2,
      configOrPluginCount: 0,
      unusedCount: 0,
      phantomCount: 0,
      indeterminateCount: 0,
    },
  },
};

const TRACE_TARGETS: Record<FixtureName, string> = {
  "node-basic": "debug",
  "react-vite": "react",
  "nextjs-app": "next",
  "expo-rn": "expo",
  "pnpm-monorepo": "ms",
};

function ensureBuiltArtifacts(): void {
  if (DIST_ARTIFACTS.every((artifact) => fs.existsSync(artifact))) {
    return;
  }
  execFileSync("pnpm", ["build"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env["NO_COLOR"];
  return env;
}

function runCli(
  args: readonly string[],
  options: { cwd?: string } = {},
): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI_ENTRY, ...args], {
    cwd: options.cwd ?? REPO_ROOT,
    encoding: "utf8",
    env: cleanEnv(),
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  return {
    status: result.status ?? -1,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

function parseJson<T>(stdout: string): T {
  return JSON.parse(stdout) as T;
}

interface ReportJson {
  schemaVersion: string;
  generatedAt?: string;
  repository: {
    rootName: string;
    lockfile: string;
    adapters: string[];
    offline: boolean;
  };
  summary: Record<string, number>;
  usage: Array<{
    workspace: string;
    packageName: string;
    status: string;
    declaredSections: string[];
    versions?: string[];
    evidence: Array<{ file: string; line: number; column: number }>;
  }>;
  diagnostics: Array<{ code: string }>;
  reachability?: Array<{
    advisoryId: string;
    packageName: string;
    affectedVersion: string;
    vulnerableSymbols: string[];
    status: string;
    entryPoint?: string;
    boundary?: string;
    callChain: Array<{ file: string; line: number; symbol: string }>;
    reason: string;
  }>;
  impact?: Array<{
    packageName: string;
    fromVersion: string;
    toVersion: string;
    symbol: string;
    changeKind: string;
    affectedUsages: Array<{ file: string; line: number; column: number }>;
  }>;
}

function syncReachabilityCache(cacheDir: string): void {
  const result = runCli([
    "intel",
    "sync",
    "--from",
    path.join(REPO_ROOT, "fixtures/reachability-app/osv-snapshot"),
    "--cache-dir",
    cacheDir,
    "--format",
    "json",
  ]);
  expect(result.status).toBe(0);
  expect(result.stderr).toBe("");
}

const tempRoot = fs.mkdtempSync(path.join(REPO_ROOT, ".tmp-cli-e2e-"));

beforeAll(() => {
  ensureBuiltArtifacts();
});

afterAll(() => {
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe("zsieve CLI (E2E)", () => {
  it("prints help and version and supports command help", () => {
    const version = runCli(["--version"]);
    expect(version.status).toBe(0);
    expect(version.stderr).toBe("");
    expect(version.stdout.trim()).toBe("1.0.0");

    const help = runCli(["--help"]);
    expect(help.status).toBe(0);
    expect(help.stderr).toBe("");
    expect(help.stdout).toMatch(/USAGE/i);
    for (const command of ["scan", "trace", "unused", "report", "reach", "impact", "intel"]) {
      expect(help.stdout).toContain(command);
    }

    const scanHelp = runCli(["scan", "--help"]);
    expect(scanHelp.status).toBe(0);
    expect(scanHelp.stdout).toMatch(/USAGE/i);
    expect(scanHelp.stdout).toContain("--fail-on");
    expect(scanHelp.stdout).toContain("--no-color");
    expect(scanHelp.stdout).toContain("--adapter");

    const traceHelp = runCli(["trace", "--help"]);
    expect(traceHelp.status).toBe(0);
    expect(traceHelp.stdout).toContain("--max-paths");
    const unusedHelp = runCli(["unused", "--help"]);
    expect(unusedHelp.status).toBe(0);
    expect(unusedHelp.stdout).toContain("--fail-on-unused");
    const reportHelp = runCli(["report", "--help"]);
    expect(reportHelp.status).toBe(0);
    expect(reportHelp.stdout).toContain("--theme");
    expect(reportHelp.stdout).toContain("--cache-dir");

    const reachHelp = runCli(["reach", "--help"]);
    expect(reachHelp.status).toBe(0);
    expect(reachHelp.stdout).toMatch(/USAGE/i);
    expect(reachHelp.stdout).toContain("--advisory");
    expect(reachHelp.stdout).toContain("--cache-dir");
    expect(reachHelp.stdout).toContain("--no-color");

    const impactHelp = runCli(["impact", "--help"]);
    expect(impactHelp.status).toBe(0);
    expect(impactHelp.stdout).toMatch(/USAGE/i);
    expect(impactHelp.stdout).toContain("--format");
    expect(impactHelp.stdout).toContain("--out");
    expect(impactHelp.stdout).toContain("--dir");
    expect(impactHelp.stdout).toContain("--offline");

    const intelHelp = runCli(["intel", "--help"]);
    expect(intelHelp.status).toBe(0);
    expect(intelHelp.stdout).toMatch(/USAGE/i);
    expect(intelHelp.stdout).toContain("sync");
    expect(intelHelp.stdout).toContain("status");

    const intelSyncHelp = runCli(["intel", "sync", "--help"]);
    expect(intelSyncHelp.status).toBe(0);
    expect(intelSyncHelp.stdout).toContain("--from");
    expect(intelSyncHelp.stdout).toContain("--cache-dir");

    const intelStatusHelp = runCli(["intel", "status", "--help"]);
    expect(intelStatusHelp.status).toBe(0);
    expect(intelStatusHelp.stdout).toContain("--cache-dir");
  });

  it("maps malformed input and configuration errors to exit code 2", () => {
    const cases: Array<{ args: string[]; pattern: RegExp }> = [
      { args: ["frobnicate"], pattern: /Unknown command/i },
      { args: ["scan", "fixtures/node-basic", "--bogus"], pattern: /Unknown option/i },
      { args: ["scan", "fixtures/node-basic", "--format", "xml"], pattern: /Invalid|Expected/i },
      { args: ["scan", "fixtures/node-basic", "extra-dir"], pattern: /Too many positional/i },
      { args: ["scan", "fixtures/node-basic", "--out"], pattern: /Missing value/i },
      { args: ["trace", "--dir", "fixtures/node-basic"], pattern: /Missing required/i },
      {
        args: ["trace", "debug", "--dir", "fixtures/node-basic", "--max-paths", "0"],
        pattern: /Invalid/i,
      },
      {
        args: ["trace", "debug", "--dir", "fixtures/node-basic", "--workspace", "nope"],
        pattern: /Unknown workspace/i,
      },
      { args: ["scan", ".tmp-cli-e2e-missing-dir"], pattern: /No package\.json/i },
      { args: ["reach", "fixtures/reachability-app", "--bogus"], pattern: /Unknown option/i },
      { args: ["reach", "fixtures/reachability-app", "--format", "xml"], pattern: /Invalid/i },
      {
        args: ["reach", "fixtures/reachability-app", "--advisory"],
        pattern: /Missing value/i,
      },
      { args: ["impact", "report-kit"], pattern: /Missing required argument/i },
      {
        args: [
          "impact",
          "report-kit",
          "fixtures/impact-dts/from",
          "fixtures/impact-dts/to",
          "--format",
          "xml",
        ],
        pattern: /Invalid|Expected/i,
      },
      {
        args: [
          "impact",
          "report-kit",
          "fixtures/impact-dts/from",
          "fixtures/impact-dts/to",
          "extra",
        ],
        pattern: /Too many positional/i,
      },
      {
        args: ["impact", "report-kit", "fixtures/impact-dts/missing", "fixtures/impact-dts/to"],
        pattern: /Unable to resolve|offline/i,
      },
      {
        args: ["reach", "fixtures/reachability-app", "extra-dir"],
        pattern: /Too many positional/i,
      },
      { args: ["intel", "frobnicate"], pattern: /Unknown intel subcommand/i },
      { args: ["intel", "sync"], pattern: /Missing required option --from/i },
      { args: ["intel", "sync", "--from"], pattern: /Missing value/i },
      {
        args: ["intel", "sync", "--from", "fixtures/osv-sample", "--bogus"],
        pattern: /Unknown option/i,
      },
      {
        args: ["intel", "sync", "--from", "fixtures/osv-sample", "extra"],
        pattern: /Too many positional/i,
      },
      {
        args: ["intel", "sync", "--from", "fixtures/osv-sample", "--format", "xml"],
        pattern: /Invalid|Expected/i,
      },
      {
        args: ["intel", "sync", "--from", ".tmp-cli-e2e-missing-osv"],
        pattern: /Unable to read OSV snapshot/i,
      },
    ];
    for (const testCase of cases) {
      const result = runCli(testCase.args);
      expect(result.status, testCase.args.join(" ")).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.stderr, testCase.args.join(" ")).toMatch(testCase.pattern);
    }

    const emptyDir = path.join(tempRoot, "empty");
    fs.mkdirSync(emptyDir, { recursive: true });
    const missingManifest = runCli(["scan", emptyDir]);
    expect(missingManifest.status).toBe(2);
    expect(missingManifest.stderr).toMatch(/No package\.json/i);

    const binLockDir = path.join(tempRoot, "bin-lock");
    fs.mkdirSync(binLockDir, { recursive: true });
    fs.writeFileSync(
      path.join(binLockDir, "package.json"),
      JSON.stringify({ name: "binary-lock-probe", dependencies: { debug: "^4.4.3" } }),
    );
    fs.writeFileSync(path.join(binLockDir, "bun.lockb"), "binary-lockfile-placeholder");
    const unsupported = runCli(["scan", binLockDir]);
    expect(unsupported.status).toBe(2);
    expect(unsupported.stdout).toBe("");
    expect(unsupported.stderr).toMatch(/bun\.lockb|Binary lockfile/i);

    const badSnapshotDir = path.join(tempRoot, "bad-osv-snapshot");
    fs.mkdirSync(badSnapshotDir, { recursive: true });
    fs.writeFileSync(path.join(badSnapshotDir, "broken.json"), "{ invalid json");
    const badSync = runCli([
      "intel",
      "sync",
      "--from",
      badSnapshotDir,
      "--cache-dir",
      path.join(tempRoot, "bad-osv-cache"),
    ]);
    expect(badSync.status).toBe(2);
    expect(badSync.stdout).toBe("");
    expect(badSync.stderr).toMatch(/Invalid OSV snapshot JSON/i);
  });

  it("scans every fixture in text, JSON, SARIF, and HTML formats", () => {
    for (const fixture of FIXTURES) {
      const dir = `fixtures/${fixture}`;
      const expected = EXPECTED[fixture];

      const text = runCli(["scan", dir, "--no-color"]);
      expect(text.status, fixture).toBe(0);
      expect(text.stderr, fixture).toBe("");
      expect(text.stdout).toContain("Zetilace Sieve");
      expect(text.stdout).toContain(expected.rootName);
      expect(text.stdout).not.toContain("\u001b[");

      const jsonResult = runCli(["scan", dir, "--format", "json"]);
      expect(jsonResult.status, fixture).toBe(0);
      expect(jsonResult.stderr, fixture).toBe("");
      const report = parseJson<ReportJson>(jsonResult.stdout);
      expect(report.schemaVersion).toBe("1.0.0");
      expect(report.generatedAt).toBeUndefined();
      expect(report.repository).toEqual({
        rootName: expected.rootName,
        lockfile: expected.lockfile,
        adapters: expected.adapters,
        offline: false,
      });
      for (const [key, count] of Object.entries(expected.counts)) {
        expect(report.summary[key], `${fixture}:${key}`).toBe(count);
      }

      const sarifResult = runCli(["scan", dir, "--format", "sarif"]);
      expect(sarifResult.status, fixture).toBe(0);
      expect(sarifResult.stderr, fixture).toBe("");
      const sarif = parseJson<{
        version: string;
        runs: Array<{
          tool: { driver: { name: string } };
          results: Array<{ ruleId: string; level: string }>;
        }>;
      }>(sarifResult.stdout);
      expect(sarif.version, fixture).toBe("2.1.0");
      expect(sarif.runs[0]?.tool.driver.name, fixture).toBe("Zetilace Sieve");
      expect(Array.isArray(sarif.runs[0]?.results), fixture).toBe(true);

      const htmlResult = runCli(["scan", dir, "--format", "html"]);
      expect(htmlResult.status, fixture).toBe(0);
      expect(htmlResult.stderr, fixture).toBe("");
      expect(htmlResult.stdout).toMatch(/<!DOCTYPE html>/i);
      expect(htmlResult.stdout).toContain("Zetilace Sieve");
      expect(htmlResult.stdout).not.toMatch(/https?:\/\//);
    }
  });

  it("reports expected per-package statuses for the fixtures", () => {
    const nodeBasic = parseJson<ReportJson>(
      runCli(["scan", "fixtures/node-basic", "--format", "json"]).stdout,
    );
    const nodeStatuses = Object.fromEntries(
      nodeBasic.usage.map((record) => [record.packageName, record.status]),
    );
    expect(nodeStatuses).toMatchObject({
      debug: "USED",
      finalhandler: "USED",
      "es5-ext": "INDETERMINATE",
      ms: "PHANTOM",
      typescript: "CONFIG_OR_PLUGIN",
    });
    expect(nodeBasic.diagnostics.map((diagnostic) => diagnostic.code)).toContain("DYNAMIC_REQUIRE");

    const react = parseJson<ReportJson>(
      runCli(["scan", "fixtures/react-vite", "--format", "json"]).stdout,
    );
    expect(
      react.usage.filter((record) => record.status === "UNUSED").map((r) => r.packageName),
    ).toEqual(["@types/react", "@types/react-dom", "lodash-es"]);

    const monorepo = parseJson<ReportJson>(
      runCli(["scan", "fixtures/pnpm-monorepo", "--format", "json"]).stdout,
    );
    expect(monorepo.usage.find((record) => record.packageName === "@fixture/shared")?.status).toBe(
      "INTERNAL_WORKSPACE",
    );
  });

  it("uses --no-color for terminal output and supports --out files with clean stdout", () => {
    const colored = runCli(["scan", "fixtures/node-basic"]);
    expect(colored.status).toBe(0);
    expect(colored.stdout).toContain("\u001b[");

    const plain = runCli(["scan", "fixtures/node-basic", "--no-color"]);
    expect(plain.status).toBe(0);
    expect(plain.stdout).not.toContain("\u001b[");

    const baseline = runCli(["scan", "fixtures/node-basic", "--format", "json"]);
    const outFile = path.join(tempRoot, "nested", "dir", "scan.json");
    const written = runCli(["scan", "fixtures/node-basic", "--format", "json", "--out", outFile]);
    expect(written.status).toBe(0);
    expect(written.stdout).toBe("");
    expect(written.stderr).toBe("");
    expect(fs.readFileSync(outFile, "utf8")).toBe(baseline.stdout);

    const htmlFile = path.join(tempRoot, "scan.html");
    const htmlWritten = runCli([
      "scan",
      "fixtures/react-vite",
      "--format",
      "html",
      "--out",
      htmlFile,
    ]);
    expect(htmlWritten.status).toBe(0);
    expect(htmlWritten.stdout).toBe("");
    expect(fs.readFileSync(htmlFile, "utf8")).toMatch(/<!DOCTYPE html>/i);
  });

  it("produces identical JSON bytes across repeated runs", () => {
    for (const args of [
      ["scan", "fixtures/nextjs-app", "--format", "json"],
      ["scan", "fixtures/react-vite", "--format", "json", "--offline"],
      ["report", "fixtures/expo-rn", "--format", "json"],
    ]) {
      const first = runCli(args);
      const second = runCli(args);
      expect(first.status, args.join(" ")).toBe(0);
      expect(first.stderr, args.join(" ")).toBe("");
      expect(second.stdout, args.join(" ")).toBe(first.stdout);
    }
  });

  it("applies --fail-on policy exit codes", () => {
    const phantomHit = runCli([
      "scan",
      "fixtures/node-basic",
      "--format",
      "json",
      "--fail-on",
      "phantom",
    ]);
    expect(phantomHit.status).toBe(1);
    expect(parseJson<ReportJson>(phantomHit.stdout).summary["phantomCount"]).toBe(1);

    const phantomPass = runCli(["scan", "fixtures/react-vite", "--fail-on", "phantom"]);
    expect(phantomPass.status).toBe(0);

    const unusedHit = runCli(["scan", "fixtures/react-vite", "--fail-on", "unused"]);
    expect(unusedHit.status).toBe(1);

    const unusedPass = runCli(["scan", "fixtures/node-basic", "--fail-on", "unused"]);
    expect(unusedPass.status).toBe(0);

    const reachablePass = runCli(["scan", "fixtures/node-basic", "--fail-on", "reachable"]);
    expect(reachablePass.status).toBe(0);

    const nonePass = runCli(["scan", "fixtures/node-basic", "--fail-on", "none"]);
    expect(nonePass.status).toBe(0);

    const reachCache = path.join(tempRoot, "reach-policy-cache");
    syncReachabilityCache(reachCache);
    const reachableHit = runCli([
      "scan",
      "fixtures/reachability-app",
      "--cache-dir",
      reachCache,
      "--fail-on",
      "reachable",
    ]);
    expect(reachableHit.status).toBe(1);
    expect(reachableHit.stdout).toContain("REACHABLE");
    const advisoryPass = runCli([
      "scan",
      "fixtures/reachability-app",
      "--cache-dir",
      reachCache,
      "--format",
      "json",
      "--fail-on",
      "none",
    ]);
    expect(advisoryPass.status).toBe(0);
  });

  it("honors --adapter overrides and --offline metadata", () => {
    const forced = runCli([
      "scan",
      "fixtures/react-vite",
      "--format",
      "json",
      "--adapter",
      "node",
      "--offline",
    ]);
    expect(forced.status).toBe(0);
    const report = parseJson<ReportJson>(forced.stdout);
    expect(report.repository.adapters).toEqual(["node"]);
    expect(report.repository.offline).toBe(true);
  });

  it("traces packages across all fixtures in text and JSON formats", () => {
    for (const fixture of FIXTURES) {
      const pkg = TRACE_TARGETS[fixture];
      const jsonResult = runCli([
        "trace",
        pkg,
        "--dir",
        `fixtures/${fixture}`,
        "--format",
        "json",
        "--max-paths",
        "3",
      ]);
      expect(jsonResult.status, `${fixture}:${pkg}`).toBe(0);
      expect(jsonResult.stderr, `${fixture}:${pkg}`).toBe("");
      const traced = parseJson<{
        schemaVersion: string;
        packageName: string;
        versions: string[];
        paths: string[][];
        usages: unknown[];
      }>(jsonResult.stdout);
      expect(traced.schemaVersion, fixture).toBe("1.0.0");
      expect(traced.packageName, fixture).toBe(pkg);
      expect(traced.versions.length, fixture).toBeGreaterThan(0);
      expect(traced.paths.length, fixture).toBeGreaterThan(0);
      expect(traced.paths.length, fixture).toBeLessThanOrEqual(3);

      const textResult = runCli(["trace", pkg, "--dir", `fixtures/${fixture}`, "--no-color"]);
      expect(textResult.status, fixture).toBe(0);
      expect(textResult.stdout, fixture).toContain(`Trace ${pkg}`);
      expect(textResult.stdout, fixture).not.toContain("\u001b[");
    }

    const debugTrace = runCli([
      "trace",
      "debug",
      "--dir",
      "fixtures/node-basic",
      "--format",
      "json",
      "--workspace",
      "node-basic-fixture",
    ]);
    expect(debugTrace.status).toBe(0);
    const traced = parseJson<{
      versions: string[];
      paths: string[][];
      usages: Array<{ packageName: string; evidence: Array<{ file: string }> }>;
    }>(debugTrace.stdout);
    expect(traced.versions).toEqual(["2.6.9", "4.4.3"]);
    expect(traced.paths.length).toBeGreaterThan(0);
    expect(traced.usages[0]?.packageName).toBe("debug");
    expect(traced.usages[0]?.evidence[0]?.file).toBe("src/index.js");

    const missing = runCli([
      "trace",
      "not-a-real-pkg",
      "--dir",
      "fixtures/node-basic",
      "--format",
      "json",
    ]);
    expect(missing.status).toBe(0);
    const missingTrace = parseJson<{ versions: string[]; paths: string[][]; usages: unknown[] }>(
      missing.stdout,
    );
    expect(missingTrace.versions).toEqual([]);
    expect(missingTrace.paths).toEqual([]);
    expect(missingTrace.usages).toEqual([]);
  });

  it("lists unused, phantom, and indeterminate packages with dev filtering and fail-on-unused", () => {
    for (const fixture of FIXTURES) {
      const result = runCli(["unused", `fixtures/${fixture}`, "--format", "json"]);
      expect(result.status, fixture).toBe(0);
      expect(result.stderr, fixture).toBe("");
      const payload = parseJson<{
        schemaVersion: string;
        includeDev: boolean;
        findings: Array<{ packageName: string; status: string; declaredSections: string[] }>;
      }>(result.stdout);
      expect(payload.schemaVersion, fixture).toBe("1.0.0");
      expect(payload.includeDev, fixture).toBe(false);
      for (const finding of payload.findings) {
        expect(["UNUSED", "PHANTOM", "INDETERMINATE"]).toContain(finding.status);
        if (finding.status === "UNUSED") {
          expect(
            finding.declaredSections.every((section) => section === "devDependencies"),
            `${fixture}:${finding.packageName}`,
          ).toBe(false);
        }
      }
    }

    const reactDefault = runCli(["unused", "fixtures/react-vite", "--format", "json"]);
    const reactDefaultPayload = parseJson<{ findings: Array<{ packageName: string }> }>(
      reactDefault.stdout,
    );
    expect(reactDefaultPayload.findings.map((finding) => finding.packageName)).toEqual([
      "lodash-es",
    ]);

    const reactIncludeDev = runCli([
      "unused",
      "fixtures/react-vite",
      "--format",
      "json",
      "--include-dev",
    ]);
    const reactDevPayload = parseJson<{ findings: Array<{ packageName: string }> }>(
      reactIncludeDev.stdout,
    );
    expect(reactDevPayload.findings.map((finding) => finding.packageName)).toEqual([
      "@types/react",
      "@types/react-dom",
      "lodash-es",
    ]);

    const nodeBasic = runCli(["unused", "fixtures/node-basic", "--format", "json"]);
    const nodePayload = parseJson<{ findings: Array<{ packageName: string; status: string }> }>(
      nodeBasic.stdout,
    );
    expect(nodePayload.findings.map((f) => `${f.status}:${f.packageName}`)).toEqual([
      "INDETERMINATE:es5-ext",
      "PHANTOM:ms",
    ]);

    const nodeText = runCli(["unused", "fixtures/node-basic", "--no-color"]);
    expect(nodeText.status).toBe(0);
    expect(nodeText.stdout).toContain("PHANTOM");
    expect(nodeText.stdout).toContain("ms");
    expect(nodeText.stdout).not.toContain("\u001b[");

    expect(runCli(["unused", "fixtures/react-vite", "--fail-on-unused"]).status).toBe(1);
    expect(runCli(["unused", "fixtures/node-basic", "--fail-on-unused"]).status).toBe(0);
    const nextDefaultFail = runCli(["unused", "fixtures/nextjs-app", "--fail-on-unused"]);
    expect(nextDefaultFail.status).toBe(0);
    const nextDevFail = runCli([
      "unused",
      "fixtures/nextjs-app",
      "--include-dev",
      "--fail-on-unused",
    ]);
    expect(nextDevFail.status).toBe(1);
  });

  it("renders offline editorial HTML reports for every fixture and supports JSON/SARIF", () => {
    for (const fixture of FIXTURES) {
      const expected = EXPECTED[fixture];
      const outFile = path.join(tempRoot, "reports", `${fixture}.html`);
      const result = runCli(["report", `fixtures/${fixture}`, "--out", outFile]);
      expect(result.status, fixture).toBe(0);
      expect(result.stdout, fixture).toBe("");
      expect(result.stderr, fixture).toBe("");
      const html = fs.readFileSync(outFile, "utf8");
      expect(html, fixture).toMatch(/<!DOCTYPE html>/i);
      expect(html, fixture).toContain("Zetilace Sieve");
      expect(html, fixture).toContain(expected.rootName);
      expect(html, fixture).toContain("--bg-page");
      expect(html, fixture).not.toMatch(/https?:\/\//);
    }

    const darkFile = path.join(tempRoot, "reports", "dark.html");
    const dark = runCli([
      "report",
      "fixtures/react-vite",
      "--out",
      darkFile,
      "--theme",
      "dark",
      "--title",
      "Audit <2026>",
    ]);
    expect(dark.status).toBe(0);
    const darkHtml = fs.readFileSync(darkFile, "utf8");
    expect(darkHtml).toContain('data-theme="dark"');
    expect(darkHtml).toContain("Audit &lt;2026&gt;");
    expect(darkHtml).not.toContain("Audit <2026>");

    const jsonReport = runCli(["report", "fixtures/node-basic", "--format", "json"]);
    expect(jsonReport.status).toBe(0);
    const parsed = parseJson<ReportJson>(jsonReport.stdout);
    expect(parsed.schemaVersion).toBe("1.0.0");
    expect(parsed.repository.rootName).toBe("node-basic-fixture");

    const sarifReport = runCli(["report", "fixtures/node-basic", "--format", "sarif"]);
    expect(sarifReport.status).toBe(0);
    const sarif = parseJson<{ version: string; runs: unknown[] }>(sarifReport.stdout);
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.runs.length).toBe(1);

    const stdoutHtml = runCli(["report", "fixtures/node-basic"]);
    expect(stdoutHtml.status).toBe(0);
    expect(stdoutHtml.stdout).toMatch(/<!DOCTYPE html>/i);
  });

  it("syncs local OSV snapshots into the offline SQLite cache and reports status", () => {
    const cacheDir = path.join(tempRoot, "intel-cache");
    const syncArgs = [
      "intel",
      "sync",
      "--from",
      "fixtures/osv-sample",
      "--cache-dir",
      cacheDir,
      "--format",
      "json",
    ];
    const first = runCli(syncArgs);
    expect(first.status).toBe(0);
    expect(first.stderr).toBe("");
    const payload = parseJson<{
      schemaVersion: string;
      command: string;
      result: {
        filesScanned: number;
        advisoriesImported: number;
        affectedEntriesImported: number;
        packageMetadataImported: number;
        skippedAdvisories: number;
        skippedPackageMetadata: number;
      };
      status: {
        initialized: boolean;
        schemaVersion: number | null;
        advisoryCount: number;
        affectedEntryCount: number;
        packageMetadataCount: number;
        latestModifiedAt: string | null;
        sources: string[];
      };
    }>(first.stdout);
    expect(payload.schemaVersion).toBe("1.0.0");
    expect(payload.command).toBe("intel sync");
    expect(payload.result).toEqual({
      filesScanned: 3,
      advisoriesImported: 5,
      affectedEntriesImported: 5,
      packageMetadataImported: 3,
      skippedAdvisories: 1,
      skippedPackageMetadata: 1,
    });
    expect(payload.status).toEqual({
      initialized: true,
      schemaVersion: 1,
      advisoryCount: 5,
      affectedEntryCount: 5,
      packageMetadataCount: 3,
      latestModifiedAt: "2026-01-19T00:00:00Z",
      sources: ["advisories.json", "extra-advisory.json", "packages.json"],
    });
    expect(fs.existsSync(path.join(cacheDir, "intel.sqlite"))).toBe(true);

    const second = runCli(syncArgs);
    expect(second.status).toBe(0);
    expect(second.stderr).toBe("");
    expect(second.stdout).toBe(first.stdout);

    const statusResult = runCli(["intel", "status", "--cache-dir", cacheDir, "--format", "json"]);
    expect(statusResult.status).toBe(0);
    expect(statusResult.stderr).toBe("");
    const statusPayload = parseJson<{ schemaVersion: string; command: string; status: unknown }>(
      statusResult.stdout,
    );
    expect(statusPayload.schemaVersion).toBe("1.0.0");
    expect(statusPayload.command).toBe("intel status");
    expect(statusPayload.status).toEqual(payload.status);

    const syncText = runCli([
      "intel",
      "sync",
      "--from",
      "fixtures/osv-sample",
      "--cache-dir",
      path.join(tempRoot, "intel-text"),
    ]);
    expect(syncText.status).toBe(0);
    expect(syncText.stdout).toContain("Intel Sync");
    expect(syncText.stdout).toContain("Advisories imported: 5");
    expect(syncText.stdout).not.toContain("\u001b[");

    const statusText = runCli(["intel", "status", "--cache-dir", cacheDir]);
    expect(statusText.status).toBe(0);
    expect(statusText.stdout).toContain("Intel Status");
    expect(statusText.stdout).toContain("Status: initialized (schema 1)");
    expect(statusText.stdout).toContain("Advisories: 5");

    const missingDir = path.join(tempRoot, "intel-not-initialized");
    const missingStatus = runCli([
      "intel",
      "status",
      "--cache-dir",
      missingDir,
      "--format",
      "json",
    ]);
    expect(missingStatus.status).toBe(0);
    expect(
      parseJson<{ status: { initialized: boolean; advisoryCount: number } }>(missingStatus.stdout)
        .status,
    ).toMatchObject({ initialized: false, advisoryCount: 0 });
    expect(fs.existsSync(path.join(missingDir, "intel.sqlite"))).toBe(false);

    const missingText = runCli(["intel", "status", "--cache-dir", missingDir]);
    expect(missingText.status).toBe(0);
    expect(missingText.stdout).toContain("not initialized");

    const defaultCwd = path.join(tempRoot, "intel-default-cwd");
    fs.mkdirSync(defaultCwd, { recursive: true });
    const defaultSync = runCli(
      ["intel", "sync", "--from", path.join(REPO_ROOT, "fixtures/osv-sample"), "--format", "json"],
      { cwd: defaultCwd },
    );
    expect(defaultSync.status).toBe(0);
    expect(defaultSync.stderr).toBe("");
    expect(fs.existsSync(path.join(defaultCwd, ".sieve", "intel.sqlite"))).toBe(true);
    const defaultStatus = runCli(["intel", "status", "--format", "json"], { cwd: defaultCwd });
    expect(defaultStatus.status).toBe(0);
    expect(
      parseJson<{ status: { initialized: boolean; advisoryCount: number } }>(defaultStatus.stdout)
        .status,
    ).toMatchObject({ initialized: true, advisoryCount: 5 });
  });

  it("produces boundary-aware reachability proofs across CLI formats and policies", () => {
    const cacheDir = path.join(tempRoot, "reach-e2e-cache");
    syncReachabilityCache(cacheDir);
    const dir = "fixtures/reachability-app";

    const text = runCli(["reach", dir, "--cache-dir", cacheDir, "--no-color"]);
    expect(text.status).toBe(0);
    expect(text.stderr).toBe("");
    expect(text.stdout).not.toContain("\u001b[");
    expect(text.stdout).toContain("Reachability");
    expect(text.stdout).toContain("3 reachable");
    expect(text.stdout).toContain("OSV-REACH-0001");
    expect(text.stdout).toContain("OSV-REACH-0005");
    expect(text.stdout).toContain("app/page.tsx:5");
    expect(text.stdout).toContain("stubs/deep-vuln/index.ts:1");
    expect(text.stdout).toContain("handlers[action]");

    const jsonResult = runCli(["reach", dir, "--cache-dir", cacheDir, "--format", "json"]);
    expect(jsonResult.status).toBe(0);
    expect(jsonResult.stderr).toBe("");
    const report = parseJson<ReportJson>(jsonResult.stdout);
    expect(report.schemaVersion).toBe("1.0.0");
    expect(report.generatedAt).toBeUndefined();
    expect(report.repository).toMatchObject({
      rootName: "reachability-app-fixture",
      lockfile: "npm",
      offline: false,
    });
    expect(report.repository.adapters).toEqual(["next", "node"]);
    expect(report.summary["reachableCount"]).toBe(3);
    expect(report.summary["unreachableCount"]).toBe(1);
    expect(report.reachability?.map((proof) => proof.advisoryId)).toEqual([
      "OSV-REACH-0001",
      "OSV-REACH-0002",
      "OSV-REACH-0003",
      "OSV-REACH-0004",
      "OSV-REACH-0005",
    ]);
    const proofsById = new Map(
      (report.reachability ?? []).map((proof) => [proof.advisoryId, proof]),
    );
    expect(proofsById.get("OSV-REACH-0001")).toMatchObject({
      status: "REACHABLE",
      entryPoint: "app/page.tsx",
      boundary: "server",
      vulnerableSymbols: ["renderTemplate"],
      callChain: [
        { file: "app/page.tsx", line: 5, symbol: "renderTemplate" },
        { file: "stubs/vuln-direct/index.ts", line: 1, symbol: "renderTemplate" },
      ],
    });
    expect(proofsById.get("OSV-REACH-0002")).toMatchObject({
      status: "REACHABLE",
      entryPoint: "app/page.tsx",
      boundary: "client",
      callChain: [
        { file: "app/page.tsx", line: 9, symbol: "ClientPanel" },
        { file: "app/client-panel.tsx", line: 6, symbol: "formatReport" },
        { file: "stubs/safe-wrapper/index.ts", line: 4, symbol: "riskyFormat" },
        { file: "stubs/deep-vuln/index.ts", line: 1, symbol: "riskyFormat" },
      ],
    });
    expect(proofsById.get("OSV-REACH-0003")).toMatchObject({
      status: "UNREACHABLE",
      callChain: [],
    });
    expect(proofsById.get("OSV-REACH-0004")).toMatchObject({
      status: "REACHABLE",
      entryPoint: "app/api/admin/route.ts",
      boundary: "server",
    });
    expect(proofsById.get("OSV-REACH-0005")).toMatchObject({
      status: "INDETERMINATE",
      entryPoint: "app/api/trigger/route.ts",
      boundary: "server",
      callChain: [{ file: "app/api/trigger/route.ts", line: 6, symbol: "handlers[action]" }],
    });
    expect(proofsById.get("OSV-REACH-0005")?.reason).toContain("Dynamic dispatch");
    expect(jsonResult.stdout).not.toContain(REPO_ROOT);
    expect(jsonResult.stdout).not.toContain(tempRoot);
    const repeatedJson = runCli(["reach", dir, "--cache-dir", cacheDir, "--format", "json"]);
    expect(repeatedJson.stdout).toBe(jsonResult.stdout);

    const filtered = runCli([
      "reach",
      dir,
      "--cache-dir",
      cacheDir,
      "--format",
      "json",
      "--advisory",
      "OSV-REACH-0004",
    ]);
    expect(filtered.status).toBe(0);
    const filteredReport = parseJson<ReportJson>(filtered.stdout);
    expect(filteredReport.reachability).toHaveLength(1);
    expect(filteredReport.reachability?.[0]?.advisoryId).toBe("OSV-REACH-0004");
    expect(filteredReport.summary["reachableCount"]).toBe(1);
    expect(filteredReport.summary["unreachableCount"]).toBe(0);

    const sarif = runCli(["reach", dir, "--cache-dir", cacheDir, "--format", "sarif"]);
    expect(sarif.status).toBe(0);
    const sarifLog = parseJson<{
      version: string;
      runs: Array<{
        results: Array<{ ruleId: string; level: string; properties: Record<string, unknown> }>;
      }>;
    }>(sarif.stdout);
    expect(sarifLog.version).toBe("2.1.0");
    const reachableResults = (sarifLog.runs[0]?.results ?? []).filter(
      (result) => result.ruleId === "sieve/reachable-vulnerability",
    );
    expect(reachableResults.map((result) => result.properties["advisoryId"]).sort()).toEqual([
      "OSV-REACH-0001",
      "OSV-REACH-0002",
      "OSV-REACH-0004",
    ]);
    expect(reachableResults.every((result) => result.level === "error")).toBe(true);

    const html = runCli(["reach", dir, "--cache-dir", cacheDir, "--format", "html"]);
    expect(html.status).toBe(0);
    expect(html.stderr).toBe("");
    expect(html.stdout).toContain('<section class="report-section" id="reachability">');
    expect(html.stdout).toContain("Reachability Proofs");
    expect(html.stdout).toContain("OSV-REACH-0001");
    expect(html.stdout).toContain("OSV-REACH-0005");
    expect(html.stdout).not.toContain("https://");

    const outFile = path.join(tempRoot, "reach", "proofs.json");
    const written = runCli([
      "reach",
      dir,
      "--cache-dir",
      cacheDir,
      "--format",
      "json",
      "--out",
      outFile,
    ]);
    expect(written.status).toBe(0);
    expect(written.stdout).toBe("");
    expect(fs.readFileSync(outFile, "utf8")).toBe(jsonResult.stdout);

    const missingCache = runCli([
      "reach",
      dir,
      "--cache-dir",
      path.join(tempRoot, "reach-missing-cache"),
    ]);
    expect(missingCache.status).toBe(2);
    expect(missingCache.stdout).toBe("");
    expect(missingCache.stderr).toMatch(/Intel cache not found/i);
  });

  it("enriches scan and report with cache-dir reachability", () => {
    const cacheDir = path.join(tempRoot, "reach-enrich-cache");
    syncReachabilityCache(cacheDir);
    const dir = "fixtures/reachability-app";

    const enrichedScan = runCli(["scan", dir, "--cache-dir", cacheDir, "--format", "json"]);
    expect(enrichedScan.status).toBe(0);
    const enrichedReport = parseJson<ReportJson>(enrichedScan.stdout);
    expect(enrichedReport.reachability).toHaveLength(5);
    expect(enrichedReport.summary["reachableCount"]).toBe(3);
    expect(enrichedReport.summary["unreachableCount"]).toBe(1);

    const baselineScan = runCli(["scan", dir, "--format", "json"]);
    expect(baselineScan.status).toBe(0);
    const baselineReport = parseJson<ReportJson>(baselineScan.stdout);
    expect(baselineReport.reachability).toBeUndefined();
    expect(baselineReport.summary["reachableCount"]).toBeUndefined();

    const enrichedReportJson = runCli(["report", dir, "--cache-dir", cacheDir, "--format", "json"]);
    expect(enrichedReportJson.status).toBe(0);
    expect(parseJson<ReportJson>(enrichedReportJson.stdout).reachability).toHaveLength(5);
  });

  it("diffs .d.ts API surfaces and maps affected call sites via the impact command", () => {
    const dir = "fixtures/impact-dts/app";
    const from = "fixtures/impact-dts/from";
    const to = "fixtures/impact-dts/to";
    const baseArgs = ["impact", "report-kit", from, to, "--dir", dir];

    const text = runCli([...baseArgs, "--no-color"]);
    expect(text.status).toBe(0);
    expect(text.stderr).toBe("");
    expect(text.stdout).toContain("Zetilace Sieve — Change Impact");
    expect(text.stdout).toContain(
      "Zetilace Sieve — Change Impact\nPackage: report-kit · 1.0.0 → 2.0.0",
    );
    expect(text.stdout).toContain("\n  [REMOVED] legacyExport\n    src/main.ts:4:3");
    expect(text.stdout).toContain("\n  [REMOVED] unusedBreaking\n    no affected call sites");
    expect(text.stdout).toContain("impacted call sites: 7");
    expect(text.stdout).toContain("[REMOVED] legacyExport");
    expect(text.stdout).toContain("[REMOVED] Reporter.legacyFormat");
    expect(text.stdout).toContain("[REMOVED] unusedBreaking");
    expect(text.stdout).toContain("[SIGNATURE_CHANGED] createClient");
    expect(text.stdout).toContain("[TYPE_INCOMPATIBLE] ReportOptions");
    expect(text.stdout).toContain("[ADDED] streamReport");
    expect(text.stdout).toContain("no affected call sites");
    expect(text.stdout).toContain("src/main.ts:13:16");
    expect(text.stdout).not.toContain("\u001b[");

    const jsonResult = runCli([...baseArgs, "--format", "json", "--offline"]);
    expect(jsonResult.status).toBe(0);
    expect(jsonResult.stderr).toBe("");
    const report = parseJson<ReportJson>(jsonResult.stdout);
    expect(report.schemaVersion).toBe("1.0.0");
    expect(report.generatedAt).toBeUndefined();
    expect(report.repository).toEqual({
      rootName: "impact-dts-app",
      lockfile: "npm",
      adapters: ["node"],
      offline: true,
    });
    expect(report.summary["impactedCallSiteCount"]).toBe(7);
    expect(report.impact?.map((record) => `${record.changeKind}:${record.symbol}`)).toEqual([
      "TYPE_INCOMPATIBLE:ReportOptions",
      "REMOVED:Reporter.legacyFormat",
      "SIGNATURE_CHANGED:createClient",
      "REMOVED:legacyExport",
      "ADDED:streamReport",
      "REMOVED:unusedBreaking",
    ]);
    const bySymbol = new Map((report.impact ?? []).map((record) => [record.symbol, record]));
    expect(bySymbol.get("legacyExport")?.affectedUsages).toEqual([
      { file: "src/main.ts", line: 4, column: 3 },
      { file: "src/main.ts", line: 13, column: 16 },
    ]);
    expect(bySymbol.get("createClient")).toMatchObject({
      packageName: "report-kit",
      fromVersion: "1.0.0",
      toVersion: "2.0.0",
      affectedUsages: [
        { file: "src/main.ts", line: 3, column: 3 },
        { file: "src/main.ts", line: 11, column: 16 },
      ],
    });
    expect(bySymbol.get("unusedBreaking")).toMatchObject({
      changeKind: "REMOVED",
      affectedUsages: [],
    });
    expect(bySymbol.get("streamReport")).toMatchObject({
      changeKind: "ADDED",
      affectedUsages: [],
    });
    expect(jsonResult.stdout).not.toContain(REPO_ROOT);
    expect(jsonResult.stdout).not.toContain(tempRoot);

    const repeated = runCli([...baseArgs, "--format", "json", "--offline"]);
    expect(repeated.status).toBe(0);
    expect(repeated.stdout).toBe(jsonResult.stdout);

    const outFile = path.join(tempRoot, "impact", "impact.json");
    const written = runCli([...baseArgs, "--format", "json", "--offline", "--out", outFile]);
    expect(written.status).toBe(0);
    expect(written.stdout).toBe("");
    expect(fs.readFileSync(outFile, "utf8")).toBe(jsonResult.stdout);

    const singleFile = runCli([
      "impact",
      "report-kit",
      `${from}/index.d.ts`,
      `${to}/index.d.ts`,
      "--dir",
      dir,
      "--format",
      "json",
    ]);
    expect(singleFile.status).toBe(0);
    expect(parseJson<ReportJson>(singleFile.stdout).impact).toHaveLength(6);

    const htmlResult = runCli([...baseArgs, "--format", "html"]);
    expect(htmlResult.status).toBe(0);
    expect(htmlResult.stderr).toBe("");
    expect(htmlResult.stdout).toContain('<section class="report-section" id="impact">');
    expect(htmlResult.stdout).toContain("Change Impact");
    expect(htmlResult.stdout).toContain('class="impact-card"');
    expect(htmlResult.stdout).toContain("impact-status--removed");
    expect(htmlResult.stdout).toContain("No affected call sites.");
    expect(htmlResult.stdout).toContain("src/main.ts:13:16");
    expect(htmlResult.stdout).not.toMatch(/https?:\/\//);
  });

  it("escapes hostile package names in HTML reports (XSS smoke)", () => {
    const dir = path.join(tempRoot, "xss-probe");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify(
        {
          name: "xss-probe",
          dependencies: { "<script>alert(1)</script>": "1.0.0" },
        },
        null,
        2,
      ),
    );
    const outFile = path.join(tempRoot, "xss.html");
    const result = runCli([
      "report",
      dir,
      "--out",
      outFile,
      "--title",
      "<img src=x onerror=alert(1)>",
    ]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    const html = fs.readFileSync(outFile, "utf8");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});
