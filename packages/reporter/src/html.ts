import type {
  ChangeImpactRecord,
  DependencySection,
  DiagnosticRecord,
  EvidenceRecord,
  PackageUsageRecord,
  ReachabilityProof,
  SieveReport,
  UsageStatus,
} from "@zetilace/sieve-graph";
import { compareText } from "@zetilace/sieve-graph";

import { REPORT_CSS } from "./html-style.js";
import { normalizeReport } from "./normalize.js";

export interface HtmlRenderOptions {
  /** Initial palette. Defaults to the official light Warm Parchment theme. */
  theme?: "light" | "dark";
  /** Editorial report title (default `"Dependency Intelligence Report"`). */
  title?: string;
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapes text for safe use in HTML text nodes and quoted attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

const USAGE_STATUS_ORDER: readonly UsageStatus[] = [
  "USED",
  "CONFIG_OR_PLUGIN",
  "INTERNAL_WORKSPACE",
  "UNUSED",
  "PHANTOM",
  "INDETERMINATE",
];

const STATUS_CLASS: Record<UsageStatus, string> = {
  USED: "status--used",
  CONFIG_OR_PLUGIN: "status--config",
  INTERNAL_WORKSPACE: "status--internal",
  UNUSED: "status--unused",
  PHANTOM: "status--phantom",
  INDETERMINATE: "status--indeterminate",
};

const SECTION_ORDER: Record<DependencySection, number> = {
  dependencies: 0,
  devDependencies: 1,
  peerDependencies: 2,
  optionalDependencies: 3,
  transitive: 4,
};

function sieveMark(): string {
  return [
    '<svg class="mark" width="38" height="38" viewBox="0 0 38 38" role="img" aria-label="Zetilace Sieve geometric mark" focusable="false">',
    '<rect x="1" y="1" width="36" height="36" fill="none" stroke="currentColor" stroke-width="1"/>',
    '<path d="M10 8V30M19 8V30M28 8V30M8 10H30M8 19H30M8 28H30" fill="none" stroke="currentColor" stroke-width="1" opacity="0.5"/>',
    '<path d="M5 24H33" fill="none" stroke="#D97757" stroke-width="2"/>',
    "</svg>",
  ].join("");
}

function sectionHeader(index: string, title: string): string {
  return `<div class="section-head"><span class="section-index">${escapeHtml(index)}</span><h2>${escapeHtml(title)}</h2></div>`;
}

function renderKpiCard(label: string, value: number, note: string): string {
  return [
    '<div class="kpi-card">',
    `<dt class="kpi-label">${escapeHtml(label)}</dt>`,
    `<dd class="kpi-value">${escapeHtml(String(value))}</dd>`,
    `<dd class="kpi-note">${escapeHtml(note)}</dd>`,
    "</div>",
  ].join("");
}

function formatSections(sections: readonly DependencySection[]): string {
  if (sections.length === 0) {
    return "—";
  }
  return [...sections]
    .sort((a, b) => {
      const byOrder = SECTION_ORDER[a] - SECTION_ORDER[b];
      return byOrder !== 0 ? byOrder : compareText(a, b);
    })
    .join(", ");
}

function recordDepth(report: SieveReport, record: PackageUsageRecord): number | undefined {
  let minDepth: number | undefined;
  for (const node of report.graph.nodes) {
    if (node.name !== record.packageName) {
      continue;
    }
    if (record.resolvedVersions.length > 0 && !record.resolvedVersions.includes(node.version)) {
      continue;
    }
    if (minDepth === undefined || node.minDepth < minDepth) {
      minDepth = node.minDepth;
    }
  }
  for (const dependencyPath of record.shortestPaths) {
    if (dependencyPath.length === 0) {
      continue;
    }
    const pathDepth = dependencyPath.length - 1;
    if (minDepth === undefined || pathDepth < minDepth) {
      minDepth = pathDepth;
    }
  }
  return minDepth;
}

function depthLabel(report: SieveReport, record: PackageUsageRecord): string {
  const isDirect = record.declaredSections.some((section) => section !== "transitive");
  let kind: string;
  if (isDirect) {
    kind = "direct";
  } else if (record.status === "PHANTOM") {
    kind = "undeclared";
  } else if (record.declaredSections.includes("transitive")) {
    kind = "transitive";
  } else {
    kind = record.declaredSections.length > 0 ? "transitive" : "undeclared";
  }
  const depth = recordDepth(report, record);
  return depth === undefined ? kind : `${kind} · depth ${depth}`;
}

function proofLabel(record: PackageUsageRecord): string {
  const proofs = [...new Set(record.evidence.map((evidence) => evidence.proof))].sort(compareText);
  if (proofs.length > 0) {
    return proofs.join(" / ");
  }
  return record.status === "INDETERMINATE" ? "INDETERMINATE" : "—";
}

function searchText(record: PackageUsageRecord): string {
  const parts: string[] = [
    record.workspace,
    record.packageName,
    record.status,
    record.declaredSections.join(" "),
    record.resolvedVersions.join(" "),
  ];
  for (const evidence of record.evidence) {
    parts.push(
      evidence.file,
      evidence.specifier,
      evidence.importKind,
      evidence.boundary,
      evidence.proof,
      evidence.adapter,
      evidence.note ?? "",
      evidence.resolvedPath ?? "",
    );
  }
  for (const dependencyPath of record.shortestPaths) {
    parts.push(dependencyPath.join(" "));
  }
  return parts.join(" ").toLowerCase();
}

function renderEvidenceList(evidence: readonly EvidenceRecord[]): string {
  if (evidence.length === 0) {
    return '<p class="empty">No static or adapter evidence recorded.</p>';
  }
  const items = evidence.map((entry) => {
    const location = `${entry.file}:${entry.line}:${entry.column}`;
    const metadata = [
      `specifier ${entry.specifier}`,
      `kind ${entry.importKind}`,
      `boundary ${entry.boundary}`,
      `proof ${entry.proof}`,
      `adapter ${entry.adapter}`,
    ];
    if (entry.resolvedPath !== undefined) {
      metadata.push(`resolved ${entry.resolvedPath}`);
    }
    if (entry.note !== undefined) {
      metadata.push(`note ${entry.note}`);
    }
    return `<li><span class="mono">${escapeHtml(location)}</span><span class="evidence-meta"> · ${metadata
      .map((part) => escapeHtml(part))
      .join(" · ")}</span></li>`;
  });
  return `<ul class="evidence-list">${items.join("")}</ul>`;
}

function renderPathList(paths: readonly (readonly string[])[]): string {
  if (paths.length === 0) {
    return '<p class="empty">No shortest path recorded.</p>';
  }
  const items = paths.map((dependencyPath) => `<li>${escapeHtml(dependencyPath.join(" → "))}</li>`);
  return `<ul class="path-list">${items.join("")}</ul>`;
}

function renderFindingRows(report: SieveReport, usage: readonly PackageUsageRecord[]): string {
  return usage
    .map((record, index) => {
      const statusClass = STATUS_CLASS[record.status];
      const declared = formatSections(record.declaredSections);
      const resolved =
        record.resolvedVersions.length > 0 ? record.resolvedVersions.join(", ") : "—";
      const evidenceCount = record.evidence.length;
      const pathCount = record.shortestPaths.length;
      const search = escapeHtml(searchText(record));
      const baseAttributes = `data-finding-id="${index}" data-status="${escapeHtml(record.status)}" data-search="${search}"`;

      const findingRow = [
        `<tr class="finding-row" ${baseAttributes} data-row-kind="finding">`,
        `<td><span class="status ${statusClass}">${escapeHtml(record.status)}</span></td>`,
        `<td><span class="package-name">${escapeHtml(record.packageName)}</span></td>`,
        `<td class="mono">${escapeHtml(record.workspace)}</td>`,
        `<td><div class="cell-stack"><span class="cell-label">Declared</span><span class="mono">${escapeHtml(declared)}</span><span class="cell-label">Resolved</span><span class="mono">${escapeHtml(resolved)}</span></div></td>`,
        `<td><div class="cell-stack"><span class="mono">${escapeHtml(depthLabel(report, record))}</span><span class="cell-label">runtime ${record.runtimeUsed ? "yes" : "no"} · type-only ${record.typeOnlyUsed ? "yes" : "no"}</span></div></td>`,
        `<td><div class="cell-stack"><span class="mono">${escapeHtml(proofLabel(record))}</span><span class="cell-label">${pathCount} shortest path${pathCount === 1 ? "" : "s"}</span></div></td>`,
        `<td><div class="cell-stack"><span class="mono">${evidenceCount} evidence</span><span class="cell-label">expand proof below</span></div></td>`,
        "</tr>",
      ].join("");

      const detailRow = [
        `<tr class="detail-row" ${baseAttributes} data-row-kind="detail">`,
        '<td colspan="7">',
        '<details class="proof-details">',
        `<summary>Evidence &amp; shortest paths (${evidenceCount} evidence · ${pathCount} paths)</summary>`,
        '<div class="details-content">',
        `<div class="proof-block"><h4>Evidence</h4>${renderEvidenceList(record.evidence)}</div>`,
        `<div class="proof-block"><h4>Shortest transitive paths</h4>${renderPathList(record.shortestPaths)}</div>`,
        "</div>",
        "</details>",
        "</td>",
        "</tr>",
      ].join("");

      return `${findingRow}${detailRow}`;
    })
    .join("");
}

function countStatus(usage: readonly PackageUsageRecord[], status: UsageStatus): number {
  return usage.filter((record) => record.status === status).length;
}

function percentOf(count: number, total: number): string {
  if (total === 0) {
    return "0.0%";
  }
  return `${((count / total) * 100).toFixed(1)}%`;
}

function renderRatioSection(usage: readonly PackageUsageRecord[]): string {
  const used = countStatus(usage, "USED");
  const config = countStatus(usage, "CONFIG_OR_PLUGIN");
  const internal = countStatus(usage, "INTERNAL_WORKSPACE");
  const unused = countStatus(usage, "UNUSED");
  const phantom = countStatus(usage, "PHANTOM");
  const indeterminate = countStatus(usage, "INDETERMINATE");
  const effective = used + config;
  const unresolved = unused + indeterminate;
  const other = phantom + internal;
  const total = usage.length;

  const segments = [
    { count: effective, fill: "#191919" },
    { count: unresolved, fill: "#D97757" },
  ];
  let cumulative = 0;
  const rects = segments
    .map((segment) => {
      if (segment.count === 0 || total === 0) {
        return "";
      }
      const start = (cumulative / total) * 1000;
      cumulative += segment.count;
      const end = (cumulative / total) * 1000;
      return `<rect x="${start.toFixed(3)}" y="0" width="${(end - start).toFixed(3)}" height="20" fill="${segment.fill}"/>`;
    })
    .join("");
  const ariaLabel = `Package usage outcomes across ${total} records: ${effective} effective, ${unresolved} unresolved, ${other} phantom or internal.`;

  const legendItems = [
    {
      swatch: "swatch--ink",
      label: "Effective used (USED + CONFIG_OR_PLUGIN)",
      count: effective,
    },
    {
      swatch: "swatch--accent",
      label: "Declared unresolved (UNUSED + INDETERMINATE)",
      count: unresolved,
    },
    {
      swatch: "swatch--hairline",
      label: "Phantom / internal (PHANTOM + INTERNAL_WORKSPACE)",
      count: other,
    },
  ]
    .map(
      (item) =>
        `<li><span class="swatch ${item.swatch}" aria-hidden="true"></span><span>${escapeHtml(item.label)}</span><span class="ratio-value">${item.count} of ${total} · ${percentOf(item.count, total)}</span></li>`,
    )
    .join("");

  return [
    `<svg class="ratio-svg" viewBox="0 0 1000 20" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(ariaLabel)}">`,
    '<rect x="0" y="0" width="1000" height="20" fill="#E5E0D8"/>',
    rects,
    "</svg>",
    `<ul class="ratio-legend">${legendItems}</ul>`,
  ].join("");
}

function renderDiagnostics(diagnostics: readonly DiagnosticRecord[]): string {
  if (diagnostics.length === 0) {
    return '<p class="empty">No diagnostics were reported. Static analysis still cannot observe runtime-only behavior outside scanned source files.</p>';
  }
  const rows = diagnostics
    .map((diagnostic) => {
      const location =
        diagnostic.file === undefined
          ? "repository"
          : `${diagnostic.file}${diagnostic.line !== undefined ? `:${diagnostic.line}` : ""}${
              diagnostic.column !== undefined ? `:${diagnostic.column}` : ""
            }`;
      const severityClass =
        diagnostic.severity === "warning" ? "severity--warning" : "severity--info";
      return [
        "<tr>",
        `<td><span class="severity ${severityClass}">${escapeHtml(diagnostic.severity)}</span></td>`,
        `<td class="mono">${escapeHtml(diagnostic.code)}</td>`,
        `<td class="mono">${escapeHtml(location)}</td>`,
        `<td class="mono">${escapeHtml(diagnostic.packageName ?? "—")}</td>`,
        `<td>${escapeHtml(diagnostic.message)}</td>`,
        "</tr>",
      ].join("");
    })
    .join("");
  return [
    '<div class="table-wrap">',
    "<table>",
    '<caption class="sr-only">Analysis diagnostics and honest limits</caption>',
    "<thead><tr><th>Severity</th><th>Code</th><th>Location</th><th>Package</th><th>Message</th></tr></thead>",
    `<tbody>${rows}</tbody>`,
    "</table>",
    "</div>",
  ].join("");
}

function reachabilityStatusClass(proof: ReachabilityProof): string {
  switch (proof.status) {
    case "REACHABLE":
      return "proof-status--reachable";
    case "UNREACHABLE":
      return "proof-status--unreachable";
    case "INDETERMINATE":
      return "proof-status--indeterminate";
  }
}

function renderReachability(proofs: readonly ReachabilityProof[]): string {
  if (proofs.length === 0) {
    return '<p class="empty">No reachability proofs were recorded.</p>';
  }
  return proofs
    .map((proof) => {
      const symbols = proof.vulnerableSymbols.length > 0 ? proof.vulnerableSymbols.join(", ") : "—";
      const chain =
        proof.callChain.length === 0
          ? '<p class="empty">No call chain recorded.</p>'
          : `<ol class="callchain">${proof.callChain
              .map(
                (entry, index) =>
                  `<li><span class="evidence-meta">${index + 1}.</span> ${escapeHtml(`${entry.file}:${entry.line}`)} · ${escapeHtml(entry.symbol)}</li>`,
              )
              .join("")}</ol>`;
      return [
        '<article class="proof-card">',
        '<div class="proof-card-head">',
        `<span class="proof-status ${reachabilityStatusClass(proof)}">${escapeHtml(proof.status)}</span>`,
        `<span class="mono">${escapeHtml(proof.advisoryId)}</span>`,
        `<span class="mono">${escapeHtml(proof.packageName)}@${escapeHtml(proof.affectedVersion)}</span>`,
        proof.boundary !== undefined
          ? `<span class="cell-label">boundary ${escapeHtml(proof.boundary)}</span>`
          : "",
        "</div>",
        `<p>${escapeHtml(proof.reason)}</p>`,
        proof.entryPoint !== undefined
          ? `<p class="mono">Entry point: ${escapeHtml(proof.entryPoint)}</p>`
          : "",
        `<p class="mono">Vulnerable symbols: ${escapeHtml(symbols)}</p>`,
        chain,
        "</article>",
      ].join("");
    })
    .join("");
}

function impactStatusClass(changeKind: ChangeImpactRecord["changeKind"]): string {
  switch (changeKind) {
    case "REMOVED":
      return "impact-status--removed";
    case "SIGNATURE_CHANGED":
      return "impact-status--signature";
    case "TYPE_INCOMPATIBLE":
      return "impact-status--type";
    case "ADDED":
      return "impact-status--added";
  }
}

function renderImpact(impact: readonly ChangeImpactRecord[]): string {
  if (impact.length === 0) {
    return '<p class="empty">No change impact records were reported.</p>';
  }
  return impact
    .map((record) => {
      const affected =
        record.affectedUsages.length === 0
          ? '<p class="empty impact-empty">No affected call sites.</p>'
          : [
              `<p class="cell-label impact-usage-label">Affected call sites (${record.affectedUsages.length})</p>`,
              `<ul class="path-list impact-usage-list">${record.affectedUsages
                .map(
                  (usage) =>
                    `<li>${escapeHtml(`${usage.file}:${usage.line}:${usage.column}`)}</li>`,
                )
                .join("")}</ul>`,
            ].join("");
      return [
        '<article class="impact-card">',
        '<div class="impact-card-head">',
        `<span class="impact-status ${impactStatusClass(record.changeKind)}">${escapeHtml(record.changeKind)}</span>`,
        `<span class="package-name">${escapeHtml(record.symbol)}</span>`,
        `<span class="mono">${escapeHtml(record.packageName)}@${escapeHtml(record.fromVersion)} → @${escapeHtml(record.toVersion)}</span>`,
        "</div>",
        affected,
        "</article>",
      ].join("");
    })
    .join("");
}

const REPORT_SCRIPT = `
(function () {
  "use strict";
  var root = document.documentElement;
  var themeToggle = document.getElementById("theme-toggle");
  function syncThemeLabel() {
    if (!themeToggle) return;
    var dark = root.getAttribute("data-theme") === "dark";
    themeToggle.textContent = dark ? "Light" : "Dark";
    themeToggle.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
  }
  if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      syncThemeLabel();
    });
    syncThemeLabel();
  }

  var rows = Array.prototype.slice.call(document.querySelectorAll("tr[data-finding-id]"));
  var details = Array.prototype.slice.call(document.querySelectorAll("details.proof-details"));
  var search = document.getElementById("ledger-search");
  var statusFilter = document.getElementById("status-filter");
  var count = document.getElementById("finding-count");
  var empty = document.getElementById("no-findings");
  var expandAll = document.getElementById("expand-all");
  var totalFindings = document.querySelectorAll('tr[data-row-kind="finding"]').length;

  function applyFilters() {
    var query = search ? String(search.value || "").trim().toLowerCase() : "";
    var statusValue = statusFilter ? String(statusFilter.value || "all") : "all";
    var shown = 0;
    rows.forEach(function (row) {
      var matchesStatus = statusValue === "all" || row.getAttribute("data-status") === statusValue;
      var matchesQuery = query.length === 0 || String(row.getAttribute("data-search") || "").indexOf(query) !== -1;
      var visible = matchesStatus && matchesQuery;
      row.hidden = !visible;
      if (visible && row.getAttribute("data-row-kind") === "finding") {
        shown += 1;
      }
    });
    if (count) {
      count.textContent = String(shown) + " of " + String(totalFindings) + " findings";
    }
    if (empty) {
      empty.hidden = shown !== 0;
      var emptyCell = empty.querySelector("td");
      if (emptyCell) {
        emptyCell.textContent = totalFindings === 0
          ? "No package usage records were reported."
          : "No findings match the current filters.";
      }
    }
  }

  if (search) search.addEventListener("input", applyFilters);
  if (statusFilter) statusFilter.addEventListener("change", applyFilters);
  if (expandAll) {
    expandAll.addEventListener("click", function () {
      var shouldOpen = details.some(function (detail) { return !detail.open; });
      details.forEach(function (detail) { detail.open = shouldOpen; });
      expandAll.textContent = shouldOpen ? "Collapse proofs" : "Expand all proofs";
    });
  }

  var printOpenState = null;
  function beforePrint() {
    printOpenState = details.map(function (detail) { return detail.open; });
    details.forEach(function (detail) { detail.open = true; });
    rows.forEach(function (row) { row.hidden = false; });
  }
  function afterPrint() {
    if (printOpenState !== null) {
      details.forEach(function (detail, index) { detail.open = Boolean(printOpenState[index]); });
      printOpenState = null;
    }
    applyFilters();
  }
  if (typeof window.addEventListener === "function") {
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
  }

  applyFilters();
})();
`;

/**
 * Renders a single self-contained offline HTML report following the Warm
 * Editorial Minimalism design system (`docs/DESIGN_SYSTEM.md`). Every dynamic
 * string is HTML-escaped, and no external scripts, fonts, styles, or CDN links
 * are referenced.
 */
export function renderHtml(report: SieveReport, options: HtmlRenderOptions = {}): string {
  const normalized = normalizeReport(report);
  const theme = options.theme === "dark" ? "dark" : "light";
  const reportTitle = options.title ?? "Dependency Intelligence Report";
  const { repository, summary, usage, diagnostics } = normalized;
  const reachableCount =
    summary.reachableCount ??
    (normalized.reachability === undefined
      ? undefined
      : normalized.reachability.filter((proof) => proof.status === "REACHABLE").length);
  const unreachableCount =
    summary.unreachableCount ??
    (normalized.reachability === undefined
      ? undefined
      : normalized.reachability.filter((proof) => proof.status === "UNREACHABLE").length);

  const kpis = [
    renderKpiCard(
      "Declared Direct",
      summary.directDeclaredCount,
      `${summary.workspaceCount} workspace${summary.workspaceCount === 1 ? "" : "s"} · ${summary.totalNodes} nodes`,
    ),
    renderKpiCard("Transitive", summary.transitiveCount, "resolved graph nodes"),
    renderKpiCard(
      "Effective Used",
      summary.usedCount + summary.configOrPluginCount,
      `${summary.usedCount} used · ${summary.configOrPluginCount} config/plugin`,
    ),
    renderKpiCard("Unused", summary.unusedCount, "declared, no proven refs"),
    renderKpiCard("Phantom", summary.phantomCount, "undeclared imports"),
    renderKpiCard("Indeterminate", summary.indeterminateCount, "dynamic ambiguity"),
    renderKpiCard("Duplicates", summary.duplicatePackageCount, "multi-version packages"),
    renderKpiCard("Cycles", summary.cycleCount, "dependency cycles"),
  ];
  if (reachableCount !== undefined) {
    kpis.push(renderKpiCard("Reachable", reachableCount, "vulnerability proofs"));
  }
  if (unreachableCount !== undefined) {
    kpis.push(renderKpiCard("Unreachable", unreachableCount, "unreachable proofs"));
  }
  if (summary.impactedCallSiteCount !== undefined) {
    kpis.push(
      renderKpiCard("Impacted Call Sites", summary.impactedCallSiteCount, "public API changes"),
    );
  }

  const presentStatuses = USAGE_STATUS_ORDER.filter((status) =>
    usage.some((record) => record.status === status),
  );
  const statusOptions = presentStatuses
    .map((status) => `<option value="${escapeHtml(status)}">${escapeHtml(status)}</option>`)
    .join("");
  const findingRows = renderFindingRows(normalized, usage);

  const adapters =
    repository.adapters.length > 0
      ? repository.adapters.map((adapter) => escapeHtml(adapter)).join(", ")
      : "none";
  const generatedMeta =
    normalized.generatedAt !== undefined
      ? `<span>generated <strong>${escapeHtml(normalized.generatedAt)}</strong></span>`
      : "<span>deterministic snapshot</span>";

  const reachabilitySection =
    normalized.reachability === undefined
      ? ""
      : [
          '<section class="report-section" id="reachability">',
          sectionHeader("05", "Reachability Proofs"),
          '<p class="section-note">Boundary-aware proof chains connecting vulnerable package symbols to application entry points.</p>',
          renderReachability(normalized.reachability),
          "</section>",
        ].join("");

  const impactSection =
    normalized.impact === undefined
      ? ""
      : [
          '<section class="report-section" id="impact">',
          sectionHeader("06", "Change Impact"),
          '<p class="section-note">Public API surface changes mapped to affected application call sites. Breaking symbols list every impacted <span class="mono">file:line:column</span> reference.</p>',
          renderImpact(normalized.impact),
          "</section>",
        ].join("");

  const metricItems = [
    ["Declared direct", summary.directDeclaredCount],
    ["Transitive", summary.transitiveCount],
    ["Effective used", summary.usedCount + summary.configOrPluginCount],
    ["Unused", summary.unusedCount],
    ["Indeterminate", summary.indeterminateCount],
    ["Phantom", summary.phantomCount],
  ]
    .map(
      ([label, value]) =>
        `<span>${escapeHtml(String(label))} <strong>${escapeHtml(String(value))}</strong></span>`,
    )
    .join("");

  const html = `<!doctype html>
<html lang="en" data-theme="${theme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="generator" content="Zetilace Sieve ${escapeHtml(normalized.tool.version)}">
<title>${escapeHtml(reportTitle)} · ${escapeHtml(repository.rootName)} · Zetilace Sieve</title>
<style>${REPORT_CSS}</style>
</head>
<body>
<div class="page">
<header class="masthead">
  <div class="masthead-top">
    <div class="brand">
      ${sieveMark()}
      <div>
        <p class="eyebrow">Zetilace Labs · Local-First Dependency Intelligence</p>
        <h1>Zetilace Sieve</h1>
        <p class="report-title">${escapeHtml(reportTitle)}</p>
      </div>
    </div>
    <button type="button" class="theme-toggle" id="theme-toggle" aria-label="${theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}">${theme === "dark" ? "Light" : "Dark"}</button>
  </div>
  <div class="meta-strip">
    <span>schema <strong>${escapeHtml(normalized.schemaVersion)}</strong></span>
    <span>repository <strong>${escapeHtml(repository.rootName)}</strong></span>
    <span>lockfile <strong>${escapeHtml(repository.lockfile)}</strong></span>
    <span>adapters <strong>${adapters}</strong></span>
    <span class="badge${repository.offline ? " badge--offline" : ""}">${repository.offline ? "offline" : "local"}</span>
    ${generatedMeta}
  </div>
</header>
<main>
<section class="report-section" id="summary">
  ${sectionHeader("01", "Executive KPI Ledger")}
  <p class="section-note">Deterministic local scan across ${summary.workspaceCount} workspace${summary.workspaceCount === 1 ? "" : "s"} and ${summary.totalNodes} dependency graph nodes.</p>
  <dl class="kpi-grid">${kpis.join("")}</dl>
</section>
<section class="report-section" id="findings">
  ${sectionHeader("02", "Findings Ledger")}
  <p class="section-note">Declared versus effective dependency usage with proof strength and expandable evidence chains. Filter by status or search package names, workspaces, files, and specifiers.</p>
  <div class="controls" role="search">
    <div class="control-field">
      <label for="ledger-search">Search</label>
      <input type="search" id="ledger-search" placeholder="Package, workspace, file, specifier…" autocomplete="off">
    </div>
    <div class="control-field">
      <label for="status-filter">Status</label>
      <select id="status-filter"><option value="all">All statuses</option>${statusOptions}</select>
    </div>
    <button type="button" class="control-button" id="expand-all">Expand all proofs</button>
    <span class="control-count" id="finding-count" aria-live="polite">${usage.length} findings</span>
  </div>
  <div class="table-wrap">
    <table>
      <caption class="sr-only">Package usage findings and evidence proofs</caption>
      <thead><tr><th>Status</th><th>Package</th><th>Workspace</th><th>Declared / Resolved</th><th>Depth</th><th>Proof</th><th>Evidence</th></tr></thead>
      <tbody>
        ${findingRows}
        <tr id="no-findings"${usage.length === 0 ? "" : " hidden"}><td colspan="7" class="empty">${usage.length === 0 ? "No package usage records were reported." : "No findings match the current filters."}</td></tr>
      </tbody>
    </table>
  </div>
</section>
<section class="report-section" id="ratio">
  ${sectionHeader("03", "Declared vs Effective Summary")}
  <p class="section-note">Flat ratio strip of package usage outcomes across all reported usage records.</p>
  ${renderRatioSection(usage)}
  <p class="metric-strip">${metricItems}</p>
</section>
<section class="report-section" id="diagnostics">
  ${sectionHeader("04", "Diagnostics & Honest Limits")}
  <p class="section-note">Explicit analyzer diagnostics and boundaries of static proof so every status stays auditable.</p>
  ${renderDiagnostics(diagnostics)}
  <h3 class="subsection-title">Honest limits</h3>
  <ul class="limits-list">
    <li>${escapeHtml(`${summary.indeterminateCount} package record(s) are INDETERMINATE because dynamic constructs or unresolved signals prevent proving or excluding usage.`)}</li>
    <li>Dynamic imports, dynamic requires, eval/Function usage, parse fallbacks or failures, unresolved specifiers, and skipped oversized files are listed above when observed; absence of a diagnostic is not proof of absence.</li>
    <li>Native autolinking and opaque framework or bundler plugins remain INDETERMINATE when they cannot be verified offline rather than being guessed as unused.</li>
    <li>Type-only imports are reported separately from runtime usage so build-time types are not confused with application runtime paths.</li>
    <li>All scanning and report rendering ran locally with zero telemetry; no source code, manifests, lockfiles, or dependency trees were uploaded.</li>
  </ul>
</section>
${reachabilitySection}
${impactSection}
</main>
<footer class="footer">
  <p>Generated locally by Zetilace Sieve · From First Logic to Infinite Scale.</p>
  <p class="mono">github.com/Zetilace-Group/Zetilace-Sieve</p>
</footer>
</div>
<script>${REPORT_SCRIPT}</script>
</body>
</html>
`;

  return html.endsWith("\n") ? html : `${html}\n`;
}
