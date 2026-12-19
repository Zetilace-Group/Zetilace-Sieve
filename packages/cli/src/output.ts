/** Replaces terminal control characters so evidence text stays single-line. */
export function terminalSafe(value: string): string {
  let safe = "";
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    const isControl = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
    safe += isControl ? " " : character;
  }
  return safe;
}

/** Ensures rendered output ends with exactly one trailing newline where needed. */
export function withTrailingNewline(value: string): string {
  return value.endsWith("\n") ? value : `${value}\n`;
}
