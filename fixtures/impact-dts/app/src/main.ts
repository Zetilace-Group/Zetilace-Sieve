import {
  apiVersion,
  createClient,
  legacyExport,
  Reporter,
  type ReportOptions,
} from "report-kit";

const options: ReportOptions = { format: "text", timeoutMs: 500 };
const reporter = new Reporter(options);
const client = createClient("localhost");
const label = reporter.format(apiVersion);
const legacy = legacyExport(label);
const rendered = reporter.legacyFormat(legacy);

console.log(client, rendered);
