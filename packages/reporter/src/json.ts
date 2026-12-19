import type { SieveReport } from "@zetilace/sieve-graph";

import { normalizeReport } from "./normalize.js";

export interface JsonRenderOptions {
  /**
   * Deterministic snapshot mode (default `true`): omits `generatedAt` so
   * identical inputs serialize byte-identically. Set to `false` to preserve an
   * explicitly supplied `generatedAt` value.
   */
  deterministic?: boolean;
  /** JSON indentation width in spaces (default `2`; `0` emits compact JSON). */
  space?: number;
}

function clampIndent(space: number | undefined): number {
  if (space === undefined || !Number.isFinite(space)) {
    return 2;
  }
  return Math.max(0, Math.min(10, Math.floor(space)));
}

/** Renders a report as canonical, deterministically sorted JSON with a final newline. */
export function renderJson(report: SieveReport, options: JsonRenderOptions = {}): string {
  const normalized = normalizeReport(report);
  if (options.deterministic ?? true) {
    delete normalized.generatedAt;
  }
  return `${JSON.stringify(normalized, null, clampIndent(options.space))}\n`;
}
