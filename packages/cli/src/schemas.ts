import * as v from "valibot";

import { CliInputError } from "./errors.js";

const nonEmptyString = v.pipe(v.string(), v.minLength(1, "expected a non-empty value"));

export const adapterSelectionSchema = v.picklist(["auto", "node", "react", "next", "expo"]);

const maxPathsSchema = v.pipe(
  v.string(),
  v.regex(/^\d+$/, "expected a positive integer"),
  v.transform((value) => Number(value)),
  v.check(
    (value) => Number.isSafeInteger(value) && value >= 1 && value <= 1000,
    "expected an integer between 1 and 1000",
  ),
);

export const scanOptionsSchema = v.object({
  dir: nonEmptyString,
  format: v.picklist(["text", "json", "sarif", "html"]),
  out: v.optional(nonEmptyString),
  adapter: adapterSelectionSchema,
  cacheDir: v.optional(nonEmptyString),
  offline: v.boolean(),
  failOn: v.picklist(["none", "phantom", "unused", "reachable"]),
  deterministic: v.boolean(),
  color: v.boolean(),
});

export const traceOptionsSchema = v.object({
  pkg: nonEmptyString,
  dir: nonEmptyString,
  workspace: v.optional(nonEmptyString),
  maxPaths: maxPathsSchema,
  format: v.picklist(["text", "json"]),
  color: v.boolean(),
});

export const unusedOptionsSchema = v.object({
  dir: nonEmptyString,
  includeDev: v.boolean(),
  format: v.picklist(["text", "json"]),
  failOnUnused: v.boolean(),
  color: v.boolean(),
});

export const reportOptionsSchema = v.object({
  dir: nonEmptyString,
  out: v.optional(nonEmptyString),
  theme: v.picklist(["light", "dark"]),
  title: v.optional(nonEmptyString),
  format: v.picklist(["html", "json", "sarif"]),
  adapter: adapterSelectionSchema,
  cacheDir: v.optional(nonEmptyString),
  offline: v.boolean(),
});

export const reachOptionsSchema = v.object({
  dir: nonEmptyString,
  advisory: v.optional(nonEmptyString),
  cacheDir: nonEmptyString,
  format: v.picklist(["text", "json", "sarif", "html"]),
  out: v.optional(nonEmptyString),
  adapter: adapterSelectionSchema,
  offline: v.boolean(),
  color: v.boolean(),
});

export const impactOptionsSchema = v.object({
  pkg: nonEmptyString,
  from: nonEmptyString,
  to: nonEmptyString,
  dir: nonEmptyString,
  format: v.picklist(["text", "json", "html"]),
  out: v.optional(nonEmptyString),
  adapter: adapterSelectionSchema,
  offline: v.boolean(),
  color: v.boolean(),
});

export const intelSyncOptionsSchema = v.object({
  from: nonEmptyString,
  cacheDir: nonEmptyString,
  format: v.picklist(["text", "json"]),
});

export const intelStatusOptionsSchema = v.object({
  cacheDir: nonEmptyString,
  format: v.picklist(["text", "json"]),
});

export type ScanCliOptions = v.InferOutput<typeof scanOptionsSchema>;
export type TraceCliOptions = v.InferOutput<typeof traceOptionsSchema>;
export type UnusedCliOptions = v.InferOutput<typeof unusedOptionsSchema>;
export type ReportCliOptions = v.InferOutput<typeof reportOptionsSchema>;
export type ReachCliOptions = v.InferOutput<typeof reachOptionsSchema>;
export type ImpactCliOptions = v.InferOutput<typeof impactOptionsSchema>;
export type IntelSyncCliOptions = v.InferOutput<typeof intelSyncOptionsSchema>;
export type IntelStatusCliOptions = v.InferOutput<typeof intelStatusOptionsSchema>;

export function validateOptions<TOut>(
  schema: v.GenericSchema<unknown, TOut>,
  input: unknown,
  label: string,
): TOut {
  const result = v.safeParse(schema, input);
  if (!result.success) {
    const issue = result.issues[0];
    throw new CliInputError(`Invalid ${label}: ${issue?.message ?? "invalid value"}`);
  }
  return result.output;
}

const nonNegativeInteger = v.pipe(v.number(), v.integer(), v.minValue(0));

const adapterIdSchema = v.picklist(["node", "react", "next", "expo"]);
const lockfileKindSchema = v.picklist(["npm", "pnpm", "yarn-v1", "yarn-berry", "bun-text", "none"]);
const dependencySectionSchema = v.picklist([
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
  "transitive",
]);
const usageStatusSchema = v.picklist([
  "USED",
  "CONFIG_OR_PLUGIN",
  "INTERNAL_WORKSPACE",
  "UNUSED",
  "PHANTOM",
  "INDETERMINATE",
]);
const importKindSchema = v.picklist([
  "esm-static",
  "esm-side-effect",
  "esm-re-export",
  "esm-dynamic-static-arg",
  "cjs-require",
  "jsx-runtime",
  "type-only",
  "config-plugin",
  "script-bin",
  "autolink-native",
]);
const boundarySchema = v.picklist(["client", "server", "shared", "unknown"]);
const proofSchema = v.picklist(["PROVEN", "ADAPTER", "INDETERMINATE"]);
const diagnosticCodeSchema = v.picklist([
  "DYNAMIC_IMPORT",
  "DYNAMIC_REQUIRE",
  "EVAL_USAGE",
  "UNRESOLVED_SPECIFIER",
  "PARSE_FALLBACK_FLOW",
  "PARSE_FAILED",
  "FILE_TOO_LARGE",
  "LOCKFILE_MISSING",
  "LOCKFILE_PARTIAL",
]);

const stringRecordSchema = v.record(v.string(), v.string());

const workspaceSchema = v.object({
  name: v.string(),
  path: v.string(),
  adapters: v.array(adapterIdSchema),
  declaredDependencies: stringRecordSchema,
  declaredDevDependencies: stringRecordSchema,
  declaredPeerDependencies: stringRecordSchema,
  declaredOptionalDependencies: stringRecordSchema,
});

const nodeSchema = v.object({
  id: v.string(),
  name: v.string(),
  version: v.string(),
  isInternal: v.boolean(),
  isDevOnly: v.boolean(),
  isOptional: v.boolean(),
  directInWorkspaces: v.array(v.string()),
  minDepth: nonNegativeInteger,
});

const edgeSchema = v.object({
  from: v.string(),
  to: v.string(),
  kind: dependencySectionSchema,
  range: v.optional(v.string()),
});

const evidenceSchema = v.object({
  file: v.string(),
  line: nonNegativeInteger,
  column: nonNegativeInteger,
  specifier: v.string(),
  resolvedPath: v.optional(v.string()),
  importKind: importKindSchema,
  boundary: boundarySchema,
  proof: proofSchema,
  adapter: adapterIdSchema,
  note: v.optional(v.string()),
});

const usageRecordSchema = v.object({
  workspace: v.string(),
  packageName: v.string(),
  declaredSections: v.array(dependencySectionSchema),
  resolvedVersions: v.array(v.string()),
  status: usageStatusSchema,
  runtimeUsed: v.boolean(),
  typeOnlyUsed: v.boolean(),
  evidence: v.array(evidenceSchema),
  shortestPaths: v.array(v.array(v.string())),
});

const diagnosticSchema = v.object({
  code: diagnosticCodeSchema,
  severity: v.picklist(["info", "warning"]),
  message: v.string(),
  file: v.optional(v.string()),
  line: v.optional(nonNegativeInteger),
  column: v.optional(nonNegativeInteger),
  packageName: v.optional(v.string()),
});

const summarySchema = v.object({
  workspaceCount: nonNegativeInteger,
  totalNodes: nonNegativeInteger,
  directDeclaredCount: nonNegativeInteger,
  transitiveCount: nonNegativeInteger,
  duplicatePackageCount: nonNegativeInteger,
  cycleCount: nonNegativeInteger,
  usedCount: nonNegativeInteger,
  configOrPluginCount: nonNegativeInteger,
  unusedCount: nonNegativeInteger,
  phantomCount: nonNegativeInteger,
  indeterminateCount: nonNegativeInteger,
  reachableCount: v.optional(nonNegativeInteger),
  unreachableCount: v.optional(nonNegativeInteger),
  impactedCallSiteCount: v.optional(nonNegativeInteger),
});

const reportEnvelopeSchema = v.object({
  schemaVersion: v.literal("1.0.0"),
  tool: v.object({
    name: v.literal("Zetilace Sieve"),
    version: nonEmptyString,
  }),
  generatedAt: v.optional(nonEmptyString),
  repository: v.object({
    rootName: nonEmptyString,
    lockfile: lockfileKindSchema,
    adapters: v.array(adapterIdSchema),
    offline: v.boolean(),
  }),
  summary: summarySchema,
  graph: v.object({
    lockfile: lockfileKindSchema,
    workspaces: v.array(workspaceSchema),
    nodes: v.array(nodeSchema),
    edges: v.array(edgeSchema),
    cycles: v.array(v.array(v.string())),
    duplicates: v.array(
      v.object({
        name: v.string(),
        versions: v.array(v.string()),
      }),
    ),
  }),
  usage: v.array(usageRecordSchema),
  diagnostics: v.array(diagnosticSchema),
  reachability: v.optional(v.array(v.unknown())),
  impact: v.optional(v.array(v.unknown())),
});

/** Asserts the generated report envelope satisfies the pinned `1.0.0` contract. */
export function assertReportEnvelope(report: unknown): void {
  const result = v.safeParse(reportEnvelopeSchema, report);
  if (!result.success) {
    const issue = result.issues[0];
    throw new Error(
      `Generated report failed schema validation: ${issue?.message ?? "unknown schema error"}`,
    );
  }
}
