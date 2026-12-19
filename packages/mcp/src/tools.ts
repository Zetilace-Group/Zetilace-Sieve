import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import {
  type AdapterId,
  compareText,
  type PackageUsageRecord,
  type ReachabilityProof,
  SCHEMA_VERSION,
  tracePackage,
} from "@zetilace/sieve-graph";
import { analyzeImpact } from "@zetilace/sieve-impact";
import { renderJson } from "@zetilace/sieve-reporter";

import { buildSieveReport, repositoryInfo, toolInfo, uniqueSortedAdapters } from "./report.js";
import {
  impactInputSchema,
  isSieveToolName,
  reachabilityInputSchema,
  type SieveToolName,
  scanInputSchema,
  traceInputSchema,
  unusedInputSchema,
} from "./schemas.js";
import { McpInputError, resolveContainedPath, type WorkspaceContext } from "./workspace.js";

function successJson(value: unknown): CallToolResult {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  return { content: [{ type: "text", text }] };
}

function successJsonText(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

function formatValidationError(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): string {
  const issue = issues[0];
  if (issue === undefined) {
    return "Input validation error: invalid arguments";
  }
  const pathText = issue.path.map(String).join(".");
  return `Input validation error: ${pathText.length > 0 ? `${pathText}: ` : ""}${issue.message}`;
}

function isDevOnlyUnused(record: PackageUsageRecord): boolean {
  return (
    record.status === "UNUSED" &&
    record.declaredSections.length > 0 &&
    record.declaredSections.every((section) => section === "devDependencies")
  );
}

function unusedFindingSelected(record: PackageUsageRecord, includeDev: boolean): boolean {
  if (
    record.status === "UNUSED" ||
    record.status === "PHANTOM" ||
    record.status === "INDETERMINATE"
  ) {
    if (!includeDev && isDevOnlyUnused(record)) {
      return false;
    }
    return true;
  }
  return false;
}

function withFilteredReachability(
  report: Awaited<ReturnType<typeof buildSieveReport>>["report"],
  advisoryId: string | undefined,
) {
  if (advisoryId === undefined) {
    return report;
  }
  const proofs: ReachabilityProof[] = (report.reachability ?? []).filter(
    (proof) => proof.advisoryId === advisoryId,
  );
  const reachableCount = proofs.filter((proof) => proof.status === "REACHABLE").length;
  const unreachableCount = proofs.filter((proof) => proof.status === "UNREACHABLE").length;
  return {
    ...report,
    summary: {
      ...report.summary,
      reachableCount,
      unreachableCount,
    },
    reachability: proofs,
  };
}

async function handleScan(rawArgs: unknown, context: WorkspaceContext): Promise<CallToolResult> {
  const parsed = scanInputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.error.issues));
  }
  const repoAbs = resolveContainedPath(context, parsed.data.path);
  const cacheDir =
    parsed.data.cacheDir !== undefined
      ? resolveContainedPath(context, parsed.data.cacheDir)
      : undefined;
  const built = await buildSieveReport(repoAbs, {
    adapter: parsed.data.adapter,
    offline: parsed.data.offline,
    ...(cacheDir !== undefined ? { cacheDir } : {}),
  });
  return successJsonText(renderJson(built.report, { deterministic: true }));
}

async function handleTrace(rawArgs: unknown, context: WorkspaceContext): Promise<CallToolResult> {
  const parsed = traceInputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.error.issues));
  }
  const repoAbs = resolveContainedPath(context, parsed.data.path);
  const built = await buildSieveReport(repoAbs);

  const traceOptions: Parameters<typeof tracePackage>[2] = { maxPaths: parsed.data.maxPaths };
  if (parsed.data.workspace !== undefined) {
    traceOptions.workspace = parsed.data.workspace;
  }
  const traced = tracePackage(built.graph, parsed.data.packageName, traceOptions);

  let workspaceName: string | undefined;
  if (parsed.data.workspace !== undefined) {
    const match = built.graph.workspaces.find(
      (workspace) =>
        workspace.name === parsed.data.workspace || workspace.path === parsed.data.workspace,
    );
    workspaceName = match?.name;
    if (match === undefined) {
      throw new McpInputError(`Unknown workspace: ${parsed.data.workspace}`);
    }
  }

  const usages = built.analysis.usage.filter((record) => {
    if (record.packageName !== parsed.data.packageName) {
      return false;
    }
    if (workspaceName !== undefined && record.workspace !== workspaceName) {
      return false;
    }
    return true;
  });

  const adapters: AdapterId[] = [];
  for (const summary of built.analysis.adapters) {
    adapters.push(...summary.adapters);
  }
  const uniqueAdapters = [...new Set(adapters)].sort(compareText);

  return successJson({
    schemaVersion: SCHEMA_VERSION,
    tool: toolInfo(),
    repository: repositoryInfo(built.rootName, built.graph, uniqueAdapters, true),
    packageName: parsed.data.packageName,
    ...(parsed.data.workspace !== undefined ? { workspace: parsed.data.workspace } : {}),
    versions: traced.versions,
    paths: traced.paths,
    usages,
  });
}

async function handleUnused(rawArgs: unknown, context: WorkspaceContext): Promise<CallToolResult> {
  const parsed = unusedInputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.error.issues));
  }
  const repoAbs = resolveContainedPath(context, parsed.data.path);
  const built = await buildSieveReport(repoAbs);
  const findings = built.analysis.usage.filter((record) =>
    unusedFindingSelected(record, parsed.data.includeDev),
  );
  const uniqueAdapters = uniqueSortedAdapters(built.analysis.adapters);
  return successJson({
    schemaVersion: SCHEMA_VERSION,
    tool: toolInfo(),
    repository: repositoryInfo(built.rootName, built.graph, uniqueAdapters, true),
    includeDev: parsed.data.includeDev,
    findings,
  });
}

async function handleReachability(
  rawArgs: unknown,
  context: WorkspaceContext,
): Promise<CallToolResult> {
  const parsed = reachabilityInputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.error.issues));
  }
  const repoAbs = resolveContainedPath(context, parsed.data.path);
  const cacheDir = resolveContainedPath(context, parsed.data.cacheDir);
  const built = await buildSieveReport(repoAbs, {
    adapter: parsed.data.adapter,
    offline: parsed.data.offline,
    cacheDir,
  });
  const report = withFilteredReachability(built.report, parsed.data.advisory);
  return successJsonText(renderJson(report, { deterministic: true }));
}

async function handleImpact(rawArgs: unknown, context: WorkspaceContext): Promise<CallToolResult> {
  const parsed = impactInputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.error.issues));
  }
  const repoAbs = resolveContainedPath(context, parsed.data.path);
  const fromAbs = resolveContainedPath(context, parsed.data.from);
  const toAbs = resolveContainedPath(context, parsed.data.to);
  const result = await analyzeImpact({
    packageName: parsed.data.packageName,
    from: fromAbs,
    to: toAbs,
    repoDir: repoAbs,
  });
  const built = await buildSieveReport(repoAbs, {
    adapter: parsed.data.adapter,
    offline: parsed.data.offline,
  });
  const report = {
    ...built.report,
    summary: {
      ...built.report.summary,
      impactedCallSiteCount: result.impactedCallSiteCount,
    },
    impact: result.records,
  };
  return successJsonText(renderJson(report, { deterministic: true }));
}

/** Executes one read-only Sieve MCP tool with strict validation and contained paths. */
export async function executeSieveTool(
  toolName: string,
  rawArgs: unknown,
  context: WorkspaceContext,
): Promise<CallToolResult> {
  try {
    if (!isSieveToolName(toolName)) {
      return errorResult(`Unknown Sieve MCP tool: ${toolName}`);
    }
    const name: SieveToolName = toolName;
    switch (name) {
      case "sieve_scan":
        return await handleScan(rawArgs, context);
      case "sieve_trace":
        return await handleTrace(rawArgs, context);
      case "sieve_unused":
        return await handleUnused(rawArgs, context);
      case "sieve_reachability":
        return await handleReachability(rawArgs, context);
      case "sieve_impact":
        return await handleImpact(rawArgs, context);
    }
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}
