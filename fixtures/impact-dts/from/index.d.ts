export interface ReportOptions {
  format: "text" | "json";
  timeoutMs?: number;
}

export declare const apiVersion: string;

export declare function createClient(host: string, timeoutMs?: number): string;

export declare function legacyExport(input: string): string;

export declare class Reporter {
  constructor(options: ReportOptions);
  format(title: string): string;
  legacyFormat(value: string): string;
}

export declare function unusedBreaking(value: number): number;
