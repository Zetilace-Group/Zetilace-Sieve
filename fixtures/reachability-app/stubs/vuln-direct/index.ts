export function renderTemplate(input: string): string {
  return `rendered:${input}`;
}

export function safeEcho(input: string): string {
  return input;
}
