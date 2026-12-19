import type { PackageUsageRecord, SieveReport, UsageStatus } from "@zetilace/sieve-graph";
import { compareText } from "@zetilace/sieve-graph";
import pc from "picocolors";

import { normalizeReport } from "./normalize.js";

export interface TerminalRenderOptions {
  /** Explicitly enable ANSI color (still disabled by `NO_COLOR` or `--no-color`). */
  color?: boolean;
  /** Disable ANSI color, equivalent to `--no-color`. */
  noColor?: boolean;
  /** Maximum attention findings listed in the terminal summary (default `12`). */
  maxFindings?: number;
  /** Document title line (default `"Zetilace Sieve"`). */
  title?: string;
}

type Palette = ReturnType<typeof pc.createColors>;

const ATTENTION_ORDER: Partial<Record<UsageStatus, number>> = {
  PHANTOM: 0,
  UNUSED: 1,
  INDETERMINATE: 2,
};

function colorEnabled(options: TerminalRenderOptions): boolean {
  if (options.noColor === true || options.color === false) {
    return false;
  }
  if (process.env["NO_COLOR"] !== undefined || process.argv.includes("--no-color")) {
    return false;
  }
  if (options.color === true) {
    return true;
  }
  return pc.isColorSupported;
}

function terminalSafe(value: string): string {
  let safe = "";
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    const isControl = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
    safe += isControl ? " " : character;
  }
  return safe;
}

function statusPaint(colors: Palette, status: UsageStatus): (text: string) => string {
  switch (status) {
    case "USED":
      return colors.green;
    case "CONFIG_OR_PLUGIN":
      return colors.cyan;
    case "INTERNAL_WORKSPACE":
      return colors.dim;
    case "UNUSED":
      return colors.yellow;
    case "PHANTOM":
      return colors.red;
    case "INDETERMINATE":
      return colors.yellow;
  }
}

function attentionDetail(record: PackageUsageRecord): string {
  switch (record.status) {
    case "PHANTOM": {
      const evidence = record.evidence[0];
      return evidence === undefined
        ? "undeclared import"
        : `${evidence.file}:${evidence.line}:${evidence.column}`;
    }
    case "UNUSED":
      return "declared, no proven references";
    case "INDETERMINATE":
      return "dynamic or unresolved signals in workspace";
    default:
      return "";
  }
}

function compareAttention(a: PackageUsageRecord, b: PackageUsageRecord): number {
  const orderA = ATTENTION_ORDER[a.status] ?? 99;
  const orderB = ATTENTION_ORDER[b.status] ?? 99;
  return (
    orderA - orderB ||
    compareText(a.workspace, b.workspace) ||
    compareText(a.packageName, b.packageName)
  );
}

/**
 * Renders a calm, high-clarity terminal summary. ANSI colors use `picocolors`
 * and are disabled by `--no-color`, `NO_COLOR`, or `options.noColor`.
 */
export function renderTerminal(report: SieveReport, options: TerminalRenderOptions = {}): string {
  const normalized = normalizeReport(report);
  const colors = pc.createColors(colorEnabled(options));
  const { summary, repository, tool } = normalized;
  const title = terminalSafe(options.title ?? "Zetilace Sieve");
  const lines: string[] = [];

  lines.push(
    `${colors.bold(title)} ${colors.dim(`v${terminalSafe(tool.version)}`)}  ${colors.dim(`schema ${normalized.schemaVersion}`)}`,
  );
  const adapters =
    repository.adapters.length > 0
      ? repository.adapters.map((adapter) => terminalSafe(adapter)).join(", ")
      : "none";
  lines.push(
    `${colors.dim("Repository")} ${terminalSafe(repository.rootName)}  ·  ` +
      `${colors.dim("lockfile")} ${terminalSafe(repository.lockfile)}  ·  ` +
      `${colors.dim("adapters")} ${adapters}  ·  ` +
      `${colors.dim("mode")} ${repository.offline ? colors.green("offline") : "local"}`,
  );

  lines.push("");
  lines.push(colors.bold("Summary"));
  lines.push(
    `  ${summary.workspaceCount} workspaces  ·  ${summary.totalNodes} graph nodes  ·  ` +
      `${summary.directDeclaredCount} declared direct  ·  ${summary.transitiveCount} transitive`,
  );
  lines.push(
    `  ${summary.duplicatePackageCount} duplicate package groups  ·  ${summary.cycleCount} cycles`,
  );

  const internalCount = normalized.usage.filter(
    (record) => record.status === "INTERNAL_WORKSPACE",
  ).length;
  const usageRows: Array<[UsageStatus, number]> = [
    ["USED", summary.usedCount],
    ["CONFIG_OR_PLUGIN", summary.configOrPluginCount],
    ["INTERNAL_WORKSPACE", internalCount],
    ["UNUSED", summary.unusedCount],
    ["PHANTOM", summary.phantomCount],
    ["INDETERMINATE", summary.indeterminateCount],
  ];
  lines.push("");
  lines.push(colors.bold("Usage"));
  for (const [status, count] of usageRows) {
    const paint = statusPaint(colors, status);
    lines.push(`  ${paint(status.padEnd(18))} ${String(count).padStart(4)}`);
  }

  const attention = normalized.usage
    .filter(
      (record) =>
        record.status === "PHANTOM" ||
        record.status === "UNUSED" ||
        record.status === "INDETERMINATE",
    )
    .sort(compareAttention);
  const maxFindings = Math.max(0, Math.floor(options.maxFindings ?? 12));
  const shown = attention.slice(0, maxFindings);
  const remaining = attention.length - shown.length;

  lines.push("");
  lines.push(colors.bold("Attention"));
  if (attention.length === 0) {
    lines.push(`  ${colors.green("No phantom, unused, or indeterminate packages found.")}`);
  } else {
    for (const record of shown) {
      const paint = statusPaint(colors, record.status);
      lines.push(
        `  ${paint(record.status.padEnd(14))} ${terminalSafe(record.packageName)} ` +
          `${colors.dim(`[${terminalSafe(record.workspace)}]`)} ` +
          `${colors.dim(terminalSafe(attentionDetail(record)))}`,
      );
    }
    if (remaining > 0) {
      lines.push(colors.dim(`  ... and ${remaining} more`));
    }
  }

  const warningCount = normalized.diagnostics.filter(
    (diagnostic) => diagnostic.severity === "warning",
  ).length;
  const infoCount = normalized.diagnostics.length - warningCount;
  lines.push("");
  lines.push(colors.bold("Diagnostics"));
  lines.push(`  ${warningCount} warnings  ·  ${infoCount} info`);

  if (normalized.reachability !== undefined) {
    const reachable = normalized.reachability.filter(
      (proof) => proof.status === "REACHABLE",
    ).length;
    const unreachable = normalized.reachability.filter(
      (proof) => proof.status === "UNREACHABLE",
    ).length;
    const indeterminate = normalized.reachability.length - reachable - unreachable;
    lines.push("");
    lines.push(colors.bold("Reachability"));
    lines.push(
      `  ${colors.red(String(reachable))} reachable  ·  ${unreachable} unreachable  ·  ${indeterminate} indeterminate`,
    );
    for (const proof of normalized.reachability) {
      const paint =
        proof.status === "REACHABLE"
          ? colors.red
          : proof.status === "UNREACHABLE"
            ? colors.dim
            : colors.yellow;
      const boundary = proof.boundary !== undefined ? ` · ${proof.boundary} boundary` : "";
      const entry = proof.entryPoint !== undefined ? ` · ${proof.entryPoint}` : "";
      lines.push(
        `  ${paint(proof.status.padEnd(13))} ${terminalSafe(proof.advisoryId)} ` +
          `${terminalSafe(`${proof.packageName}@${proof.affectedVersion}`)}${terminalSafe(boundary)}${terminalSafe(entry)}`,
      );
      if (proof.vulnerableSymbols.length > 0) {
        lines.push(colors.dim(`    symbols: ${terminalSafe(proof.vulnerableSymbols.join(", "))}`));
      }
      lines.push(colors.dim(`    ${terminalSafe(proof.reason)}`));
      for (const step of proof.callChain) {
        lines.push(
          colors.dim(
            `    ${terminalSafe(`${step.file}:${step.line}`)} · ${terminalSafe(step.symbol)}`,
          ),
        );
      }
    }
  }

  if (normalized.impact !== undefined) {
    const affectedCallsites =
      summary.impactedCallSiteCount ??
      normalized.impact.reduce((total, record) => total + record.affectedUsages.length, 0);
    lines.push("");
    lines.push(colors.bold("Change Impact"));
    lines.push(
      `  ${normalized.impact.length} API change records  ·  ${affectedCallsites} affected call sites`,
    );
  }

  lines.push("");
  lines.push(
    colors.dim("Generated locally by Zetilace Sieve · From First Logic to Infinite Scale."),
  );

  return `${lines.join("\n")}\n`;
}
