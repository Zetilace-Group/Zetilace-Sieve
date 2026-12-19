export interface ReportOptions {
  format: "text" | "json";
  timeoutMs: number;
  retries: number;
}

export declare const apiVersion: string;

export declare function createClient(host: string, timeoutMs: number, retries: number): string;

export declare class Reporter {
  constructor(options: ReportOptions);
  format(title: string): string;
}

export declare function streamReport(host: string): string;
