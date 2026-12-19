import fsp from "node:fs/promises";
import path from "node:path";

import {
  type AdapterId,
  type ChangeImpactRecord,
  compareText,
  type DependencyGraph,
  type PackageUsageRecord,
  type ReachabilityProof,
  SCHEMA_VERSION,
  type SieveReport,
  tracePackage,
} from "@zetilace/sieve-graph";
import { analyzeImpact, type ImpactAnalysisResult } from "@zetilace/sieve-impact";
import {
  DEFAULT_INTEL_CACHE_DIR,
  getIntelStatus,
  type IntelImportResult,
  type IntelStatus,
  importOsvSnapshot,
  resolveIntelCacheDbPath,
} from "@zetilace/sieve-intel";
import { renderHtml, renderJson, renderSarif, renderTerminal } from "@zetilace/sieve-reporter";
import { type ArgsDef, defineCommand } from "citty";

import { CliInputError, errorMessage } from "./errors.js";
import { terminalSafe, withTrailingNewline } from "./output.js";
import { type BuiltSieveReport, buildSieveReport, repositoryInfo, toolInfo } from "./report.js";
import {
  assertReportEnvelope,
  impactOptionsSchema,
  intelStatusOptionsSchema,
  intelSyncOptionsSchema,
  reachOptionsSchema,
  reportOptionsSchema,
  scanOptionsSchema,
  traceOptionsSchema,
  unusedOptionsSchema,
  validateOptions,
} from "./schemas.js";

export const scanArgs = {
  dir: {
    type: "positional",
    description: "Repository directory to scan",
    required: false,
    default: ".",
  },
  format: {
    type: "enum",
    options: ["text", "json", "sarif", "html"],
    default: "text",
    description: "Output format",
  },
  out: {
    type: "string",
    description: "Write rendered output to a file",
  },
  adapter: {
    type: "enum",
    options: ["auto", "node", "react", "next", "expo"],
    default: "auto",
    description: "Framework adapter selection",
  },
  "cache-dir": {
    type: "string",
    description: "Local SQLite intel cache directory for reachability enrichment",
  },
  offline: {
    type: "boolean",
    default: false,
    description: "Mark the scan as explicitly offline (no network access is ever performed)",
  },
  "fail-on": {
    type: "enum",
    options: ["none", "phantom", "unused", "reachable"],
    default: "none",
    description: "Exit with code 1 when this finding class is present",
  },
  color: {
    type: "boolean",
    default: true,
    negativeDescription: "Disable ANSI color output",
  },
} satisfies ArgsDef;

export const traceArgs = {
  pkg: {
    type: "positional",
    description: "Package name to trace",
    required: true,
  },
  dir: {
    type: "string",
    default: ".",
    description: "Repository directory",
  },
  workspace: {
    type: "string",
    description: "Restrict tracing to a workspace name or relative path",
  },
  "max-paths": {
    type: "string",
    default: "5",
    description: "Maximum shortest paths to return (1–1000)",
  },
  format: {
    type: "enum",
    options: ["text", "json"],
    default: "text",
    description: "Output format",
  },
  color: {
    type: "boolean",
    default: true,
    negativeDescription: "Disable ANSI color output",
  },
} satisfies ArgsDef;

export const unusedArgs = {
  dir: {
    type: "positional",
    description: "Repository directory to inspect",
    required: false,
    default: ".",
  },
  "include-dev": {
    type: "boolean",
    default: false,
    description: "Include devDependencies-only findings",
  },
  format: {
    type: "enum",
    options: ["text", "json"],
    default: "text",
    description: "Output format",
  },
  "fail-on-unused": {
    type: "boolean",
    default: false,
    description: "Exit with code 1 when UNUSED findings are present",
  },
  color: {
    type: "boolean",
    default: true,
    negativeDescription: "Disable ANSI color output",
  },
} satisfies ArgsDef;

export const reportArgs = {
  dir: {
    type: "positional",
    description: "Repository directory to analyze",
    required: false,
    default: ".",
  },
  out: {
    type: "string",
    description: "Write the report to a file instead of stdout",
  },
  theme: {
    type: "enum",
    options: ["light", "dark"],
    default: "light",
    description: "Initial HTML palette",
  },
  title: {
    type: "string",
    description: "Editorial report title",
  },
  format: {
    type: "enum",
    options: ["html", "json", "sarif"],
    default: "html",
    description: "Output format",
  },
  adapter: {
    type: "enum",
    options: ["auto", "node", "react", "next", "expo"],
    default: "auto",
    description: "Framework adapter selection",
  },
  "cache-dir": {
    type: "string",
    description: "Local SQLite intel cache directory for reachability enrichment",
  },
  offline: {
    type: "boolean",
    default: false,
    description: "Mark the report as offline",
  },
} satisfies ArgsDef;

export const reachArgs = {
  dir: {
    type: "positional",
    description: "Repository directory to analyze",
    required: false,
    default: ".",
  },
  advisory: {
    type: "string",
    description: "Restrict output to a single advisory ID",
  },
  "cache-dir": {
    type: "string",
    default: DEFAULT_INTEL_CACHE_DIR,
    description: "Local SQLite intel cache directory",
  },
  format: {
    type: "enum",
    options: ["text", "json", "sarif", "html"],
    default: "text",
    description: "Output format",
  },
  out: {
    type: "string",
    description: "Write rendered output to a file",
  },
  adapter: {
    type: "enum",
    options: ["auto", "node", "react", "next", "expo"],
    default: "auto",
    description: "Framework adapter selection",
  },
  offline: {
    type: "boolean",
    default: false,
    description: "Mark the run as explicitly offline",
  },
  color: {
    type: "boolean",
    default: true,
    negativeDescription: "Disable ANSI color output",
  },
} satisfies ArgsDef;

export const impactArgs = {
  pkg: {
    type: "positional",
    description: "Package name to compare",
    required: true,
  },
  from: {
    type: "positional",
    description: "Baseline local package directory, .d.ts file, .tgz tarball, or offline version",
    required: true,
  },
  to: {
    type: "positional",
    description: "Target local package directory, .d.ts file, .tgz tarball, or offline version",
    required: true,
  },
  dir: {
    type: "string",
    default: ".",
    description: "Repository directory whose call sites are mapped",
  },
  format: {
    type: "enum",
    options: ["text", "json", "html"],
    default: "text",
    description: "Output format",
  },
  out: {
    type: "string",
    description: "Write rendered output to a file",
  },
  adapter: {
    type: "enum",
    options: ["auto", "node", "react", "next", "expo"],
    default: "auto",
    description: "Framework adapter selection for the report envelope",
  },
  offline: {
    type: "boolean",
    default: false,
    description: "Mark the report as explicitly offline",
  },
  color: {
    type: "boolean",
    default: true,
    negativeDescription: "Disable ANSI color output",
  },
} satisfies ArgsDef;

export const intelSyncArgs = {
  from: {
    type: "string",
    description: "Offline OSV JSON snapshot file or directory",
  },
  "cache-dir": {
    type: "string",
    default: DEFAULT_INTEL_CACHE_DIR,
    description: "Local SQLite cache directory",
  },
  format: {
    type: "enum",
    options: ["text", "json"],
    default: "text",
    description: "Output format",
  },
} satisfies ArgsDef;

export const intelStatusArgs = {
  "cache-dir": {
    type: "string",
    default: DEFAULT_INTEL_CACHE_DIR,
    description: "Local SQLite cache directory",
  },
  format: {
    type: "enum",
    options: ["text", "json"],
    default: "text",
    description: "Output format",
  },
} satisfies ArgsDef;

async function writeOutputFile(outPath: string, content: string): Promise<void> {
  const resolved = path.resolve(outPath);
  try {
    await fsp.mkdir(path.dirname(resolved), { recursive: true });
    await fsp.writeFile(resolved, content, "utf8");
  } catch (error) {
    throw new CliInputError(`Unable to write output file ${outPath}: ${errorMessage(error)}`);
  }
}

async function emit(content: string, out: string | undefined): Promise<void> {
  if (out !== undefined) {
    await writeOutputFile(out, content);
    return;
  }
  process.stdout.write(content);
}

function renderScanReport(
  built: BuiltSieveReport,
  format: "text" | "json" | "sarif" | "html",
  color: boolean,
): string {
  switch (format) {
    case "json":
      return renderJson(built.report, { deterministic: true });
    case "sarif":
      return renderSarif(built.report);
    case "html":
      return renderHtml(built.report);
    case "text":
      return withTrailingNewline(renderTerminal(built.report, { noColor: !color, color: color }));
  }
}

function scanPolicyTriggered(
  built: BuiltSieveReport,
  failOn: "none" | "phantom" | "unused" | "reachable",
): boolean {
  switch (failOn) {
    case "phantom":
      return built.analysis.usage.some((record) => record.status === "PHANTOM");
    case "unused":
      return built.analysis.usage.some((record) => record.status === "UNUSED");
    case "reachable":
      return (built.report.reachability ?? []).some((proof) => proof.status === "REACHABLE");
    case "none":
      return false;
  }
}

export const scanCommand = defineCommand({
  meta: {
    name: "scan",
    description: "Run a full dependency graph + usage scan",
  },
  args: scanArgs,
  async run({ args }) {
    const options = validateOptions(
      scanOptionsSchema,
      {
        dir: args["dir"],
        format: args["format"],
        out: args["out"],
        adapter: args["adapter"],
        cacheDir: args["cache-dir"],
        offline: args["offline"],
        failOn: args["fail-on"],
        deterministic: true,
        color: args["color"],
      },
      "scan options",
    );

    const built = await buildSieveReport(options.dir, {
      adapter: options.adapter,
      offline: options.offline,
      ...(options.cacheDir !== undefined ? { cacheDir: options.cacheDir } : {}),
    });
    const content = renderScanReport(built, options.format, options.color);
    await emit(content, options.out);
    return scanPolicyTriggered(built, options.failOn) ? 1 : 0;
  },
});

export const traceCommand = defineCommand({
  meta: {
    name: "trace",
    description: "Show shortest dependency paths and direct code usages for a package",
  },
  args: traceArgs,
  async run({ args }) {
    const options = validateOptions(
      traceOptionsSchema,
      {
        pkg: args["pkg"],
        dir: args["dir"],
        workspace: args["workspace"],
        maxPaths: args["max-paths"],
        format: args["format"],
        color: args["color"],
      },
      "trace options",
    );

    const built = await buildSieveReport(options.dir);
    const traceOptions: Parameters<typeof tracePackage>[2] = { maxPaths: options.maxPaths };
    if (options.workspace !== undefined) {
      traceOptions.workspace = options.workspace;
    }
    const traced = tracePackage(built.graph, options.pkg, traceOptions);

    let workspaceName: string | undefined;
    if (options.workspace !== undefined) {
      const match = built.graph.workspaces.find(
        (workspace) => workspace.name === options.workspace || workspace.path === options.workspace,
      );
      workspaceName = match?.name;
      if (match === undefined) {
        throw new CliInputError(`Unknown workspace: ${options.workspace}`);
      }
    }

    const usages = built.analysis.usage.filter((record) => {
      if (record.packageName !== options.pkg) {
        return false;
      }
      if (workspaceName !== undefined && record.workspace !== workspaceName) {
        return false;
      }
      return true;
    });

    const adapters: AdapterId[] = [];
    for (const summary of built.analysis.adapters) {
      adapters.push(...summary.adapters);
    }

    if (options.format === "json") {
      const payload = {
        schemaVersion: SCHEMA_VERSION,
        tool: toolInfo(),
        repository: repositoryInfo(built.rootName, built.graph, adapters),
        packageName: options.pkg,
        ...(options.workspace !== undefined ? { workspace: options.workspace } : {}),
        versions: traced.versions,
        paths: traced.paths,
        usages,
      };
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
      return 0;
    }

    const lines: string[] = [];
    lines.push(terminalSafe(`Zetilace Sieve — Trace ${options.pkg}`));
    lines.push(
      terminalSafe(
        `Repository: ${built.rootName} · lockfile: ${built.graph.lockfile}` +
          (options.workspace !== undefined ? ` · workspace: ${options.workspace}` : ""),
      ),
    );
    lines.push("");
    lines.push(`Versions: ${traced.versions.length > 0 ? traced.versions.join(", ") : "none"}`);
    lines.push(`Shortest paths: ${traced.paths.length}`);
    if (traced.paths.length === 0) {
      lines.push("  (no graph paths found)");
    } else {
      for (const pathNodes of traced.paths) {
        lines.push(`  ${terminalSafe(pathNodes.join(" -> "))}`);
      }
    }
    lines.push("");
    lines.push(`Code usages: ${usages.length}`);
    if (usages.length === 0) {
      lines.push("  (no direct code usages found)");
    } else {
      for (const record of usages) {
        lines.push(
          `  ${terminalSafe(`[${record.status}] ${record.workspace} · ${record.packageName}`)}` +
            (record.declaredSections.length > 0
              ? ` · declared: ${record.declaredSections.join(", ")}`
              : " · undeclared"),
        );
        for (const evidence of record.evidence) {
          const note = evidence.note !== undefined ? ` · ${evidence.note}` : "";
          lines.push(
            `    ${terminalSafe(
              `${evidence.file}:${evidence.line}:${evidence.column}  ` +
                `${evidence.importKind} "${evidence.specifier}" (${evidence.proof}, ${evidence.adapter})${note}`,
            )}`,
          );
        }
        if (record.evidence.length === 0) {
          lines.push("    (no direct evidence; declared only)");
        }
      }
    }
    process.stdout.write(withTrailingNewline(lines.join("\n")));
    return 0;
  },
});

function isDevOnlyUnused(record: PackageUsageRecord): boolean {
  return (
    record.status === "UNUSED" &&
    record.declaredSections.length > 0 &&
    record.declaredSections.every((section) => section === "devDependencies")
  );
}

function unusedFindingSelected(record: PackageUsageRecord, includeDev: boolean): boolean {
  if (
    record.status === "UNUSED" ||
    record.status === "PHANTOM" ||
    record.status === "INDETERMINATE"
  ) {
    if (!includeDev && isDevOnlyUnused(record)) {
      return false;
    }
    return true;
  }
  return false;
}

function renderUnusedText(
  rootName: string,
  graph: DependencyGraph,
  findings: readonly PackageUsageRecord[],
  includeDev: boolean,
): string {
  const lines: string[] = [];
  lines.push(terminalSafe("Zetilace Sieve — Unused, Phantom & Indeterminate Packages"));
  lines.push(
    terminalSafe(
      `Repository: ${rootName} · lockfile: ${graph.lockfile} · dev findings: ${
        includeDev ? "included" : "excluded"
      }`,
    ),
  );
  lines.push("");
  if (findings.length === 0) {
    lines.push("No unused, phantom, or indeterminate packages found.");
    return withTrailingNewline(lines.join("\n"));
  }
  const groups: Array<[PackageUsageRecord["status"], string]> = [
    ["UNUSED", "Unused declared"],
    ["PHANTOM", "Phantom / undeclared imports"],
    ["INDETERMINATE", "Indeterminate"],
  ];
  for (const [status, label] of groups) {
    const records = findings.filter((record) => record.status === status);
    if (records.length === 0) {
      continue;
    }
    lines.push(`${label} (${records.length})`);
    for (const record of records) {
      const declared =
        record.declaredSections.length > 0 ? record.declaredSections.join(", ") : "undeclared";
      const evidence = record.evidence[0];
      const where =
        evidence !== undefined ? ` · ${evidence.file}:${evidence.line}:${evidence.column}` : "";
      lines.push(
        terminalSafe(
          `  [${status}] ${record.workspace} · ${record.packageName} · ${declared}${where}`,
        ),
      );
    }
    lines.push("");
  }
  return withTrailingNewline(lines.join("\n").trimEnd());
}

export const unusedCommand = defineCommand({
  meta: {
    name: "unused",
    description: "List unused declared, phantom, and indeterminate packages",
  },
  args: unusedArgs,
  async run({ args }) {
    const options = validateOptions(
      unusedOptionsSchema,
      {
        dir: args["dir"],
        includeDev: args["include-dev"],
        format: args["format"],
        failOnUnused: args["fail-on-unused"],
        color: args["color"],
      },
      "unused options",
    );

    const built = await buildSieveReport(options.dir);
    const findings = built.analysis.usage.filter((record) =>
      unusedFindingSelected(record, options.includeDev),
    );

    if (options.format === "json") {
      const adapters: AdapterId[] = [];
      for (const summary of built.analysis.adapters) {
        adapters.push(...summary.adapters);
      }
      const uniqueAdapters = [...new Set(adapters)].sort(compareText);
      const payload = {
        schemaVersion: SCHEMA_VERSION,
        tool: toolInfo(),
        repository: repositoryInfo(built.rootName, built.graph, uniqueAdapters),
        includeDev: options.includeDev,
        findings,
      };
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    } else {
      process.stdout.write(
        renderUnusedText(built.rootName, built.graph, findings, options.includeDev),
      );
    }

    if (options.failOnUnused) {
      const hasUnused = findings.some((record) => record.status === "UNUSED");
      return hasUnused ? 1 : 0;
    }
    return 0;
  },
});

export const reportCommand = defineCommand({
  meta: {
    name: "report",
    description: "Generate a standalone offline editorial HTML report (or JSON/SARIF)",
  },
  args: reportArgs,
  async run({ args }) {
    const options = validateOptions(
      reportOptionsSchema,
      {
        dir: args["dir"],
        out: args["out"],
        theme: args["theme"],
        title: args["title"],
        format: args["format"],
        adapter: args["adapter"],
        cacheDir: args["cache-dir"],
        offline: args["offline"],
      },
      "report options",
    );

    const built = await buildSieveReport(options.dir, {
      adapter: options.adapter,
      offline: options.offline,
      ...(options.cacheDir !== undefined ? { cacheDir: options.cacheDir } : {}),
    });

    let content: string;
    switch (options.format) {
      case "html": {
        const htmlOptions: Parameters<typeof renderHtml>[1] = { theme: options.theme };
        if (options.title !== undefined) {
          htmlOptions.title = options.title;
        }
        content = renderHtml(built.report, htmlOptions);
        break;
      }
      case "json":
        content = renderJson(built.report, { deterministic: true });
        break;
      case "sarif":
        content = renderSarif(built.report);
        break;
    }
    await emit(content, options.out);
    return 0;
  },
});

function withFilteredReachability(
  report: SieveReport,
  advisoryId: string | undefined,
): SieveReport {
  if (advisoryId === undefined) {
    return report;
  }
  const proofs: ReachabilityProof[] = (report.reachability ?? []).filter(
    (proof) => proof.advisoryId === advisoryId,
  );
  const reachableCount = proofs.filter((proof) => proof.status === "REACHABLE").length;
  const unreachableCount = proofs.filter((proof) => proof.status === "UNREACHABLE").length;
  return {
    ...report,
    summary: {
      ...report.summary,
      reachableCount,
      unreachableCount,
    },
    reachability: proofs,
  };
}

export const reachCommand = defineCommand({
  meta: {
    name: "reach",
    description: "Run boundary-aware call-graph reachability against the local intel cache",
  },
  args: reachArgs,
  async run({ args }) {
    const options = validateOptions(
      reachOptionsSchema,
      {
        dir: args["dir"],
        advisory: args["advisory"],
        cacheDir: args["cache-dir"],
        format: args["format"],
        out: args["out"],
        adapter: args["adapter"],
        offline: args["offline"],
        color: args["color"],
      },
      "reach options",
    );

    const built = await buildSieveReport(options.dir, {
      adapter: options.adapter,
      offline: options.offline,
      cacheDir: options.cacheDir,
    });
    const report = withFilteredReachability(built.report, options.advisory);

    let content: string;
    switch (options.format) {
      case "json":
        content = renderJson(report, { deterministic: true });
        break;
      case "sarif":
        content = renderSarif(report);
        break;
      case "html":
        content = renderHtml(report);
        break;
      case "text":
        content = withTrailingNewline(
          renderTerminal(report, { noColor: !options.color, color: options.color }),
        );
        break;
    }
    await emit(content, options.out);
    return 0;
  },
});

function renderImpactText(
  rootName: string,
  result: ImpactAnalysisResult,
  offline: boolean,
): string {
  const lines: string[] = [
    "Zetilace Sieve — Change Impact",
    `Package: ${result.packageName} · ${result.fromVersion} → ${result.toVersion}`,
    `Repository: ${rootName} · offline: ${offline ? "yes" : "no"}`,
    `Public symbols: ${result.fromSymbolCount} → ${result.toSymbolCount}`,
    `API changes: ${result.changes.length} · impacted call sites: ${result.impactedCallSiteCount}`,
  ];
  if (result.records.length === 0) {
    lines.push("");
    lines.push("No public API changes found.");
  } else {
    for (const record of result.records) {
      lines.push("");
      lines.push(`  [${record.changeKind}] ${record.symbol}`);
      if (record.affectedUsages.length === 0) {
        lines.push("    no affected call sites");
        continue;
      }
      for (const usage of record.affectedUsages) {
        lines.push(`    ${usage.file}:${usage.line}:${usage.column}`);
      }
    }
  }
  return withTrailingNewline(lines.map((line) => terminalSafe(line)).join("\n"));
}

export const impactCommand = defineCommand({
  meta: {
    name: "impact",
    description: "Diff public .d.ts API surfaces and map breaking changes to call sites",
  },
  args: impactArgs,
  async run({ args }) {
    const options = validateOptions(
      impactOptionsSchema,
      {
        pkg: args["pkg"],
        from: args["from"],
        to: args["to"],
        dir: args["dir"],
        format: args["format"],
        out: args["out"],
        adapter: args["adapter"],
        offline: args["offline"],
        color: args["color"],
      },
      "impact options",
    );

    const result = await analyzeImpact({
      packageName: options.pkg,
      from: options.from,
      to: options.to,
      repoDir: options.dir,
    });
    const built = await buildSieveReport(options.dir, {
      adapter: options.adapter,
      offline: options.offline,
    });
    const impact: ChangeImpactRecord[] = result.records;
    const report: SieveReport = {
      ...built.report,
      summary: {
        ...built.report.summary,
        impactedCallSiteCount: result.impactedCallSiteCount,
      },
      impact,
    };
    assertReportEnvelope(report);

    let content: string;
    switch (options.format) {
      case "json":
        content = renderJson(report, { deterministic: true });
        break;
      case "html":
        content = renderHtml(report);
        break;
      case "text":
        content = renderImpactText(built.rootName, result, options.offline);
        break;
    }
    await emit(content, options.out);
    return 0;
  },
});

function displayCachePath(cacheDir: string): string {
  const dbPath = resolveIntelCacheDbPath(cacheDir);
  const relative = path.relative(process.cwd(), dbPath);
  if (relative.length > 0 && !relative.startsWith("..") && !path.isAbsolute(relative)) {
    return relative.split(path.sep).join("/");
  }
  return dbPath.split(path.sep).join("/");
}

function renderIntelSyncText(
  cacheDir: string,
  result: IntelImportResult,
  status: IntelStatus,
): string {
  const lines = [
    "Zetilace Sieve — Intel Sync",
    `Cache: ${displayCachePath(cacheDir)}`,
    `Files scanned: ${result.filesScanned}`,
    `Advisories imported: ${result.advisoriesImported} (${result.affectedEntriesImported} npm affected entries)`,
    `Package metadata imported: ${result.packageMetadataImported}`,
    `Skipped: ${result.skippedAdvisories} advisories, ${result.skippedPackageMetadata} package metadata`,
    `Cache status: ${status.advisoryCount} advisories · ${status.affectedEntryCount} affected entries · ${status.packageMetadataCount} package metadata`,
  ];
  return withTrailingNewline(terminalSafe(lines.join("\n")));
}

function renderIntelStatusText(cacheDir: string, status: IntelStatus): string {
  const lines = ["Zetilace Sieve — Intel Status", `Cache: ${displayCachePath(cacheDir)}`];
  if (!status.initialized) {
    lines.push("Status: not initialized (run `zsieve intel sync --from <path>`)");
  } else {
    lines.push(`Status: initialized (schema ${status.schemaVersion})`);
    lines.push(`Advisories: ${status.advisoryCount}`);
    lines.push(`Affected entries: ${status.affectedEntryCount}`);
    lines.push(`Package metadata: ${status.packageMetadataCount}`);
    lines.push(`Latest modified: ${status.latestModifiedAt ?? "none"}`);
    lines.push(`Sources: ${status.sources.length > 0 ? status.sources.join(", ") : "none"}`);
  }
  return withTrailingNewline(terminalSafe(lines.join("\n")));
}

export const intelSyncCommand = defineCommand({
  meta: {
    name: "sync",
    description: "Import an offline OSV JSON snapshot into the local SQLite cache",
  },
  args: intelSyncArgs,
  async run({ args }) {
    const options = validateOptions(
      intelSyncOptionsSchema,
      {
        from: args["from"],
        cacheDir: args["cache-dir"],
        format: args["format"],
      },
      "intel sync options",
    );

    const cacheDbPath = resolveIntelCacheDbPath(options.cacheDir);
    const result = await importOsvSnapshot(options.from, cacheDbPath);
    const status = getIntelStatus(cacheDbPath);

    if (options.format === "json") {
      const payload = {
        schemaVersion: SCHEMA_VERSION,
        tool: toolInfo(),
        command: "intel sync",
        result,
        status,
      };
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    } else {
      process.stdout.write(renderIntelSyncText(options.cacheDir, result, status));
    }
    return 0;
  },
});

export const intelStatusCommand = defineCommand({
  meta: {
    name: "status",
    description: "Show the local offline SQLite intel cache status",
  },
  args: intelStatusArgs,
  async run({ args }) {
    const options = validateOptions(
      intelStatusOptionsSchema,
      {
        cacheDir: args["cache-dir"],
        format: args["format"],
      },
      "intel status options",
    );

    const cacheDbPath = resolveIntelCacheDbPath(options.cacheDir);
    const status = getIntelStatus(cacheDbPath);
    if (options.format === "json") {
      const payload = {
        schemaVersion: SCHEMA_VERSION,
        tool: toolInfo(),
        command: "intel status",
        status,
      };
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    } else {
      process.stdout.write(renderIntelStatusText(options.cacheDir, status));
    }
    return 0;
  },
});

export const intelCommand = defineCommand({
  meta: {
    name: "intel",
    description: "Manage the local offline OSV vulnerability cache",
  },
  subCommands: {
    sync: intelSyncCommand,
    status: intelStatusCommand,
  },
});
