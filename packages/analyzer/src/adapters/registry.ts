import type fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import type { AdapterId, CodeBoundary, WorkspaceInfo } from "@zetilace/sieve-graph";
import { compareText } from "@zetilace/sieve-graph";
import type { ResolverOverrides } from "../resolver.js";
import { DEFAULT_IGNORED_DIRECTORIES } from "../scanner.js";
import { expoAdapter } from "./expo.js";
import { nextAdapter } from "./next.js";
import { nodeAdapter } from "./node.js";
import { reactAdapter } from "./react.js";
import type {
  AdapterContext,
  AdapterWorkspace,
  FrameworkAdapter,
  NonImportUsage,
} from "./types.js";
import {
  basename,
  dedupeNonImportUsages,
  isConfigFileName,
  parseJsonc,
  sortNonImportUsages,
  uniqueSortedStrings,
  workspaceRelativePath,
} from "./util.js";

export type AdapterSelection = AdapterId | "auto";

export interface CollectAdapterPlanOptions {
  /** `"auto"` detects every applicable adapter; an id forces that adapter. */
  adapter?: AdapterSelection;
  /**
   * Known workspace paths. Nested `package.json` directories outside this set
   * are skipped as foreign projects.
   */
  workspacePaths?: readonly string[];
}

export interface WorkspaceAdapterPlan {
  workspace: string;
  workspacePath: string;
  adapters: AdapterId[];
  primaryAdapter: AdapterId;
  entryPoints: string[];
  configFiles: string[];
  nonImportUsages: NonImportUsage[];
  resolverOverrides?: ResolverOverrides;
}

export const FRAMEWORK_ADAPTERS: readonly FrameworkAdapter[] = [
  nodeAdapter,
  reactAdapter,
  nextAdapter,
  expoAdapter,
];

const ADAPTERS_BY_ID = new Map<AdapterId, FrameworkAdapter>(
  FRAMEWORK_ADAPTERS.map((adapter) => [adapter.id, adapter]),
);

export function getAdapter(id: AdapterId): FrameworkAdapter {
  const adapter = ADAPTERS_BY_ID.get(id);
  if (adapter === undefined) {
    throw new Error(`Unknown framework adapter: ${id}`);
  }
  return adapter;
}

export function detectAdapterIds(
  workspace: AdapterWorkspace,
  selection: AdapterSelection = "auto",
): AdapterId[] {
  if (selection !== "auto") {
    return selection === "node" ? ["node"] : ["node", selection];
  }
  const ids: AdapterId[] = ["node"];
  if (getAdapter("next").detect(workspace)) {
    ids.push("next");
  }
  if (getAdapter("expo").detect(workspace)) {
    ids.push("expo");
  }
  if (!ids.includes("next") && !ids.includes("expo") && getAdapter("react").detect(workspace)) {
    ids.push("react");
  }
  return ids;
}

export function primaryAdapterId(adapters: readonly AdapterId[]): AdapterId {
  if (adapters.includes("next")) {
    return "next";
  }
  if (adapters.includes("expo")) {
    return "expo";
  }
  if (adapters.includes("react")) {
    return "react";
  }
  return "node";
}

async function listWorkspaceFiles(
  rootDir: string,
  workspacePath: string,
  workspacePaths?: readonly string[],
): Promise<string[]> {
  const rootAbs = path.resolve(rootDir);
  const startAbs = path.resolve(rootAbs, workspacePath === "." ? "" : workspacePath);
  const startRelative = workspacePath === "." ? "" : workspacePath.replaceAll("\\", "/");
  const ignored = new Set<string>(DEFAULT_IGNORED_DIRECTORIES);
  const knownWorkspaces =
    workspacePaths === undefined
      ? undefined
      : new Set(workspacePaths.map((entry) => entry.replace(/^\.\//, "")));
  const files: string[] = [];

  const walk = async (absoluteDir: string, relativeDir: string): Promise<void> => {
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(absoluteDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => compareText(a.name, b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        continue;
      }
      const relativePath = relativeDir.length === 0 ? entry.name : `${relativeDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (ignored.has(entry.name)) {
          continue;
        }
        if (knownWorkspaces !== undefined && !knownWorkspaces.has(relativePath)) {
          try {
            const marker = await fsp.stat(path.join(absoluteDir, entry.name, "package.json"));
            if (marker.isFile()) {
              continue;
            }
          } catch {
            // No package.json marker: keep walking this directory.
          }
        }
        await walk(path.join(absoluteDir, entry.name), relativePath);
        continue;
      }
      if (entry.isFile()) {
        files.push(relativePath);
      }
    }
  };

  await walk(startAbs, startRelative);
  return files.sort(compareText);
}

function shouldPreload(file: string): boolean {
  const name = basename(file);
  if (name === "package.json" || name === "index.html" || name.endsWith(".html")) {
    return true;
  }
  return isConfigFileName(name);
}

const MAX_PRELOAD_BYTES = 512 * 1024;

async function loadAdapterContents(
  rootDir: string,
  files: readonly string[],
): Promise<Map<string, string>> {
  const rootAbs = path.resolve(rootDir);
  const contents = new Map<string, string>();
  for (const file of files) {
    if (!shouldPreload(file)) {
      continue;
    }
    const absolutePath = path.resolve(rootAbs, file);
    try {
      const stats = await fsp.stat(absolutePath);
      if (!stats.isFile() || stats.size > MAX_PRELOAD_BYTES) {
        continue;
      }
      contents.set(file, await fsp.readFile(absolutePath, "utf8"));
    } catch {
      // Unreadable config files are skipped; the analyzer stays deterministic.
    }
  }
  return contents;
}

function uniqueExtensions(values: readonly string[]): string[] {
  return [...new Set(values)];
}

export function mergeAdapterResolverOverrides(
  adapters: readonly FrameworkAdapter[],
  workspace: AdapterWorkspace,
): ResolverOverrides | undefined {
  let extensions: string[] | undefined;
  let mainFields: string[] | undefined;
  let conditionNames: string[] | undefined;
  let alias: Record<string, string | readonly string[]> | undefined;
  let preferRelative: boolean | undefined;

  for (const adapter of adapters) {
    const overrides = adapter.getResolverOverrides(workspace);
    if (overrides.extensions !== undefined) {
      extensions = uniqueExtensions([...(extensions ?? []), ...overrides.extensions]);
    }
    if (overrides.mainFields !== undefined) {
      mainFields = [...overrides.mainFields];
    }
    if (overrides.conditionNames !== undefined) {
      conditionNames = [...overrides.conditionNames];
    }
    if (overrides.alias !== undefined) {
      alias = { ...(alias ?? {}), ...overrides.alias };
    }
    if (overrides.preferRelative !== undefined) {
      preferRelative = overrides.preferRelative;
    }
  }

  const result: ResolverOverrides = {};
  if (extensions !== undefined) {
    result.extensions = extensions;
  }
  if (mainFields !== undefined) {
    result.mainFields = mainFields;
  }
  if (conditionNames !== undefined) {
    result.conditionNames = conditionNames;
  }
  if (alias !== undefined) {
    result.alias = alias;
  }
  if (preferRelative !== undefined) {
    result.preferRelative = preferRelative;
  }
  return Object.keys(result).length === 0 ? undefined : result;
}

/**
 * Merges adapter-derived overrides with caller overrides. Adapter extension
 * order is preserved first; caller values win for scalar fields and aliases.
 */
export function mergeResolverOverrideObjects(
  base: ResolverOverrides | undefined,
  extra: ResolverOverrides | undefined,
): ResolverOverrides | undefined {
  if (base === undefined) {
    return extra;
  }
  if (extra === undefined) {
    return base;
  }
  const extensions =
    base.extensions !== undefined || extra.extensions !== undefined
      ? uniqueExtensions([...(base.extensions ?? []), ...(extra.extensions ?? [])])
      : undefined;
  const mainFields = extra.mainFields ?? base.mainFields;
  const conditionNames = extra.conditionNames ?? base.conditionNames;
  const alias =
    base.alias !== undefined || extra.alias !== undefined
      ? { ...(base.alias ?? {}), ...(extra.alias ?? {}) }
      : undefined;
  const preferRelative = extra.preferRelative ?? base.preferRelative;

  const result: ResolverOverrides = {};
  if (extensions !== undefined) {
    result.extensions = extensions;
  }
  if (mainFields !== undefined) {
    result.mainFields = [...mainFields];
  }
  if (conditionNames !== undefined) {
    result.conditionNames = [...conditionNames];
  }
  if (alias !== undefined) {
    result.alias = alias;
  }
  if (preferRelative !== undefined) {
    result.preferRelative = preferRelative;
  }
  return result;
}

export async function collectWorkspaceAdapterPlan(
  rootDir: string,
  workspace: WorkspaceInfo,
  options: CollectAdapterPlanOptions = {},
): Promise<WorkspaceAdapterPlan> {
  const rootAbs = path.resolve(rootDir);
  const files = await listWorkspaceFiles(rootAbs, workspace.path, options.workspacePaths);
  const contents = await loadAdapterContents(rootAbs, files);
  const adapterWorkspace: AdapterWorkspace = {
    rootDir: rootAbs,
    workspace,
    files,
    contents,
  };

  const adapters = detectAdapterIds(adapterWorkspace, options.adapter ?? "auto");
  const instances = adapters.map((id) => getAdapter(id));
  const primaryAdapter = primaryAdapterId(adapters);
  const fileSet = new Set(files);

  const readFile = async (relativePath: string): Promise<string | undefined> => {
    const absolutePath = path.resolve(rootAbs, relativePath);
    const rootPrefix = `${rootAbs}${path.sep}`;
    if (absolutePath !== rootAbs && !absolutePath.startsWith(rootPrefix)) {
      return undefined;
    }
    try {
      return await fsp.readFile(absolutePath, "utf8");
    } catch {
      return undefined;
    }
  };

  const context: AdapterContext = {
    ...adapterWorkspace,
    readFile,
    readJson: async (relativePath: string) => {
      const text = await readFile(relativePath);
      if (text === undefined) {
        return undefined;
      }
      try {
        return parseJsonc(text);
      } catch {
        return undefined;
      }
    },
    hasFile: (relativePath: string) => fileSet.has(relativePath),
  };

  const entryPoints = uniqueSortedStrings(
    instances.flatMap((adapter) => adapter.getEntryPoints(adapterWorkspace)),
  );
  const configFiles = uniqueSortedStrings(
    files.filter((file) => instances.some((adapter) => adapter.isConfigFile?.(file) === true)),
  );

  const usages: NonImportUsage[] = [];
  for (const adapter of instances) {
    for (const usage of await adapter.extractNonImportUsages(context)) {
      usages.push({ ...usage, adapter: primaryAdapter });
    }
  }
  const nonImportUsages = sortNonImportUsages(dedupeNonImportUsages(usages));
  const resolverOverrides = mergeAdapterResolverOverrides(instances, adapterWorkspace);

  const plan: WorkspaceAdapterPlan = {
    workspace: workspace.name,
    workspacePath: workspace.path,
    adapters,
    primaryAdapter,
    entryPoints,
    configFiles,
    nonImportUsages,
  };
  if (resolverOverrides !== undefined) {
    plan.resolverOverrides = resolverOverrides;
  }
  return plan;
}

export function classifyBoundary(
  adapters: readonly AdapterId[],
  filePath: string,
  sourceText: string,
): CodeBoundary {
  for (const id of [...adapters].reverse()) {
    const boundary = getAdapter(id).classifyBoundary?.(filePath, sourceText);
    if (boundary !== undefined && boundary !== "unknown") {
      return boundary;
    }
  }
  return "unknown";
}

/** Classifies a repository-relative file using workspace-relative conventions. */
export function classifyWorkspaceBoundary(
  plan: WorkspaceAdapterPlan,
  filePath: string,
  sourceText: string,
): CodeBoundary {
  const relative = workspaceRelativePath(plan.workspacePath, filePath) ?? filePath;
  return classifyBoundary(plan.adapters, relative, sourceText);
}
