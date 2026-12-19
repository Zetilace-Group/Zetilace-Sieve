import { riskyFormat } from "deep-vuln";

export function formatReport(value: string): string {
  return riskyFormat(value);
}
