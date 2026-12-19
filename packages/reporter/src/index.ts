/**
 * `@zetilace/sieve-reporter` — canonical JSON, SARIF 2.1.0, standalone offline
 * editorial HTML, and calm terminal formatting for Zetilace Sieve reports.
 */

export type {
  ChangeImpactRecord,
  DiagnosticRecord,
  LockfileKind,
  ReachabilityProof,
  SchemaVersion,
  SieveReport,
  SieveSummary,
} from "@zetilace/sieve-graph";
export type { HtmlRenderOptions } from "./html.js";
export { escapeHtml, renderHtml } from "./html.js";
export type { JsonRenderOptions } from "./json.js";
export { renderJson } from "./json.js";
export { renderSarif } from "./sarif.js";
export type { TerminalRenderOptions } from "./terminal.js";
export { renderTerminal } from "./terminal.js";
