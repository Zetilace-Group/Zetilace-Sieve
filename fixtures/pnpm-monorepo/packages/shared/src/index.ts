import ms from "ms";

export function formatLabel(value: string): string {
  return `[${value.trim()}]`;
}

export function formatDuration(durationMs: number): string {
  return ms(durationMs);
}
