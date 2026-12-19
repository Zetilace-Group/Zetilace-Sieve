export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Bracket-index access for `Record<string, unknown>` under
 * `noPropertyAccessFromIndexSignature` without tripping `useLiteralKeys`.
 */
export function readField(record: Record<string, unknown>, key: string): unknown {
  return record[key];
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function summarizeParserError(messages: readonly string[]): string {
  const first = messages[0]?.split("\n")[0]?.trim() ?? "unknown parse error";
  return first.length > 200 ? `${first.slice(0, 197)}...` : first;
}
