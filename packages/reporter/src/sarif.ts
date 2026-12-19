import type { PackageUsageRecord, SieveReport, UsageStatus } from "@zetilace/sieve-graph";
import { compareText } from "@zetilace/sieve-graph";

import { normalizeReport } from "./normalize.js";

type SarifLevel = "error" | "warning" | "note";

interface SarifMessage {
  text: string;
}

interface SarifRule {
  id: string;
  name: string;
  shortDescription: SarifMessage;
  fullDescription: SarifMessage;
  defaultConfiguration: { level: SarifLevel };
  helpUri: string;
}

interface SarifRegion {
  startLine: number;
  startColumn?: number;
}

interface SarifLocation {
  physicalLocation: {
    artifactLocation: { uri: string };
    region?: SarifRegion;
  };
}

interface SarifResult {
  ruleId: string;
  level: SarifLevel;
  message: SarifMessage;
  locations: SarifLocation[];
  properties: Record<string, unknown>;
}

interface SarifLog {
  $schema: string;
  version: "2.1.0";
  runs: Array<{
    tool: {
      driver: {
        name: string;
        version: string;
        informationUri: string;
        rules: SarifRule[];
      };
    };
    properties: Record<string, unknown>;
    results: SarifResult[];
  }>;
}

const HELP_URI = "https://github.com/Zetilace-Group/Zetilace-Sieve";

const RULES: SarifRule[] = [
  {
    id: "sieve/phantom-dependency",
    name: "PhantomDependency",
    shortDescription: {
      text: "Undeclared package imported by workspace source.",
    },
    fullDescription: {
      text: "A package is imported directly in workspace source without being declared in that workspace manifest.",
    },
    defaultConfiguration: { level: "error" },
    helpUri: HELP_URI,
  },
  {
    id: "sieve/unused-dependency",
    name: "UnusedDependency",
    shortDescription: {
      text: "Declared package has no proven references.",
    },
    fullDescription: {
      text: "A package is declared in a workspace manifest and has no static, type-only, adapter, script, or config evidence, with no dynamic ambiguity in the workspace.",
    },
    defaultConfiguration: { level: "warning" },
    helpUri: HELP_URI,
  },
  {
    id: "sieve/indeterminate-usage",
    name: "IndeterminateUsage",
    shortDescription: {
      text: "Package usage cannot be proven or excluded statically.",
    },
    fullDescription: {
      text: "A package is declared and unobserved while the workspace contains dynamic imports, dynamic requires, eval/Function usage, parse failures, or skipped oversized files.",
    },
    defaultConfiguration: { level: "note" },
    helpUri: HELP_URI,
  },
  {
    id: "sieve/reachable-vulnerability",
    name: "ReachableVulnerability",
    shortDescription: {
      text: "Vulnerable package code is reachable from an application entry point.",
    },
    fullDescription: {
      text: "A reachability proof connects a declared vulnerable package and symbol path to an application entry point without an unreachable boundary.",
    },
    defaultConfiguration: { level: "error" },
    helpUri: HELP_URI,
  },
];

interface UsageRuleMapping {
  ruleId: string;
  level: SarifLevel;
}

const USAGE_RULE_MAP: Partial<Record<UsageStatus, UsageRuleMapping>> = {
  PHANTOM: { ruleId: "sieve/phantom-dependency", level: "error" },
  UNUSED: { ruleId: "sieve/unused-dependency", level: "warning" },
  INDETERMINATE: { ruleId: "sieve/indeterminate-usage", level: "note" },
};

function positiveInteger(value: number, fallback = 1): number {
  if (!Number.isFinite(value) || value < 1) {
    return fallback;
  }
  return Math.floor(value);
}

function workspacePackageJsonUri(report: SieveReport, workspaceName: string): string {
  const workspace = report.graph.workspaces.find((candidate) => candidate.name === workspaceName);
  if (workspace === undefined || workspace.path === ".") {
    return "package.json";
  }
  return `${workspace.path}/package.json`;
}

function usageLocation(report: SieveReport, record: PackageUsageRecord): SarifLocation {
  const evidence = record.evidence[0];
  if (evidence !== undefined) {
    return {
      physicalLocation: {
        artifactLocation: { uri: evidence.file },
        region: {
          startLine: positiveInteger(evidence.line),
          startColumn: positiveInteger(evidence.column),
        },
      },
    };
  }
  return {
    physicalLocation: {
      artifactLocation: { uri: workspacePackageJsonUri(report, record.workspace) },
      region: { startLine: 1 },
    },
  };
}

function usageMessage(record: PackageUsageRecord): string {
  switch (record.status) {
    case "PHANTOM":
      return `Undeclared package "${record.packageName}" is imported in workspace "${record.workspace}".`;
    case "UNUSED":
      return `Declared package "${record.packageName}" has no proven references in workspace "${record.workspace}".`;
    case "INDETERMINATE":
      return `Usage of package "${record.packageName}" in workspace "${record.workspace}" is indeterminate due to dynamic or unresolved analysis signals.`;
    default:
      return `Package "${record.packageName}" in workspace "${record.workspace}" has status ${record.status}.`;
  }
}

function buildUsageResult(
  report: SieveReport,
  record: PackageUsageRecord,
): SarifResult | undefined {
  const mapping = USAGE_RULE_MAP[record.status];
  if (mapping === undefined) {
    return undefined;
  }
  return {
    ruleId: mapping.ruleId,
    level: mapping.level,
    message: { text: usageMessage(record) },
    locations: [usageLocation(report, record)],
    properties: {
      workspace: record.workspace,
      packageName: record.packageName,
      status: record.status,
      declaredSections: [...record.declaredSections],
      resolvedVersions: [...record.resolvedVersions],
      runtimeUsed: record.runtimeUsed,
      typeOnlyUsed: record.typeOnlyUsed,
    },
  };
}

function compareSarifResults(a: SarifResult, b: SarifResult): number {
  const locationA = a.locations[0]?.physicalLocation;
  const locationB = b.locations[0]?.physicalLocation;
  return (
    compareText(a.ruleId, b.ruleId) ||
    compareText(locationA?.artifactLocation.uri ?? "", locationB?.artifactLocation.uri ?? "") ||
    (locationA?.region?.startLine ?? 0) - (locationB?.region?.startLine ?? 0) ||
    (locationA?.region?.startColumn ?? 0) - (locationB?.region?.startColumn ?? 0) ||
    compareText(a.message.text, b.message.text) ||
    compareText(JSON.stringify(a.properties), JSON.stringify(b.properties))
  );
}

/**
 * Renders a report as SARIF 2.1.0 for CI / GitHub Code Scanning.
 *
 * Mapping follows `docs/SCHEMA.md`: `PHANTOM` → error, `UNUSED` → warning,
 * `INDETERMINATE` → note, `REACHABLE` → error. `UNREACHABLE` proofs are
 * omitted from CI errors and remain available in JSON and HTML reports.
 */
export function renderSarif(report: SieveReport): string {
  const normalized = normalizeReport(report);
  const results: SarifResult[] = [];

  for (const record of normalized.usage) {
    const result = buildUsageResult(normalized, record);
    if (result !== undefined) {
      results.push(result);
    }
  }

  for (const proof of normalized.reachability ?? []) {
    if (proof.status !== "REACHABLE") {
      continue;
    }
    const firstChain = proof.callChain[0];
    const uri = firstChain?.file ?? proof.entryPoint ?? "package.json";
    const startLine = positiveInteger(firstChain?.line ?? 1);
    const evidence: SarifLocation = {
      physicalLocation: {
        artifactLocation: { uri },
        region: { startLine },
      },
    };
    results.push({
      ruleId: "sieve/reachable-vulnerability",
      level: "error",
      message: {
        text: `Advisory ${proof.advisoryId} is reachable in ${proof.packageName}@${proof.affectedVersion}: ${proof.reason}`,
      },
      locations: [evidence],
      properties: {
        advisoryId: proof.advisoryId,
        packageName: proof.packageName,
        affectedVersion: proof.affectedVersion,
        status: proof.status,
        vulnerableSymbols: [...proof.vulnerableSymbols],
        ...(proof.entryPoint !== undefined ? { entryPoint: proof.entryPoint } : {}),
        ...(proof.boundary !== undefined ? { boundary: proof.boundary } : {}),
        callChain: proof.callChain.map((entry) => ({
          file: entry.file,
          line: entry.line,
          symbol: entry.symbol,
        })),
        reason: proof.reason,
      },
    });
  }

  results.sort(compareSarifResults);

  const log: SarifLog = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: normalized.tool.name,
            version: normalized.tool.version,
            informationUri: HELP_URI,
            rules: RULES,
          },
        },
        properties: {
          schemaVersion: normalized.schemaVersion,
          rootName: normalized.repository.rootName,
          lockfile: normalized.repository.lockfile,
          adapters: [...normalized.repository.adapters],
          offline: normalized.repository.offline,
        },
        results,
      },
    ],
  };

  return `${JSON.stringify(log, null, 2)}\n`;
}
