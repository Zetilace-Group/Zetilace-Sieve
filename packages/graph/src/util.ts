export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Bracket-index access for `Record<string, unknown>` under
 * `noPropertyAccessFromIndexSignature`.
 */
export function readField(record: Record<string, unknown>, key: string): unknown {
  return record[key];
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
