import path from "node:path";

import { GraphInputError } from "../errors.js";
import type { DependencySection, DiagnosticRecord } from "../schema/core.js";
import { compareText } from "../schema/sort.js";
import { errorMessage, isRecord, readField } from "../util.js";
import { normalizeWorkspacePath, stripPeerSuffix } from "./shared.js";
import {
  internalWorkspaceNodeId,
  type LockEdge,
  type LockfileParseContext,
  type LockNode,
  type ParsedLockfile,
  type WorkspaceDependencyQuery,
} from "./types.js";

const NODE_MODULES_MARKER = "node_modules/";

function packageNameFromKey(key: string): string | null {
  const index = key.lastIndexOf(NODE_MODULES_MARKER);
  if (index === -1) {
    return null;
  }
  const name = key.slice(index + NODE_MODULES_MARKER.length);
  return name.length > 0 ? name : null;
}

function addEntryEdges(
  entry: Record<string, unknown>,
  fromPath: string,
  fromId: string,
  resolveFromBase: (basePath: string, depName: string) => string | undefined,
  edges: LockEdge[],
): void {
  const sections: ReadonlyArray<readonly [string, DependencySection]> = [
    ["dependencies", "transitive"],
    ["optionalDependencies", "optionalDependencies"],
  ];
  for (const [field, kind] of sections) {
    const deps = entry[field];
    if (!isRecord(deps)) {
      continue;
    }
    for (const depName of Object.keys(deps).sort(compareText)) {
      const rangeValue = deps[depName];
      const range = typeof rangeValue === "string" ? rangeValue : "";
      const target = resolveFromBase(fromPath, depName);
      if (target !== undefined) {
        edges.push({ from: fromId, to: target, kind, range });
      }
    }
  }
}

function parseNpmPackages(
  packages: Record<string, unknown>,
  ctx: LockfileParseContext,
  diagnostics: DiagnosticRecord[],
): ParsedLockfile {
  const entryMap = new Map<string, Record<string, unknown>>();
  for (const key of Object.keys(packages).sort(compareText)) {
    const entry = packages[key];
    if (isRecord(entry)) {
      entryMap.set(key, entry);
    }
  }

  const nodes = new Map<string, LockNode>();
  const pathToNodeId = new Map<string, string>();

  for (const [key, entry] of entryMap) {
    if (key === "" || !key.startsWith(NODE_MODULES_MARKER)) {
      continue;
    }
    if (readField(entry, "link") === true) {
      continue;
    }
    const version = readField(entry, "version");
    if (typeof version !== "string" || version.length === 0) {
      continue;
    }
    const rawName = readField(entry, "name");
    const name =
      typeof rawName === "string" && rawName.length > 0 ? rawName : packageNameFromKey(key);
    if (name === null) {
      continue;
    }
    const id = `${name}@${version}`;
    pathToNodeId.set(key, id);
    const optional = readField(entry, "optional") === true;
    const existing = nodes.get(id);
    if (existing) {
      if (optional) {
        existing.isOptionalHint = true;
      }
    } else {
      nodes.set(id, { id, name, version, isOptionalHint: optional });
    }
  }

  const resolveEntryTarget = (
    entryKey: string,
    entry: Record<string, unknown>,
    depName: string,
  ): string | undefined => {
    if (readField(entry, "link") === true) {
      const resolved = readField(entry, "resolved");
      if (typeof resolved === "string") {
        const wsPath = normalizeWorkspacePath(resolved);
        const workspace = ctx.workspacesByPath.get(wsPath);
        if (workspace) {
          return internalWorkspaceNodeId(workspace);
        }
      }
      const workspaceByName = ctx.workspacesByName.get(depName);
      return workspaceByName ? internalWorkspaceNodeId(workspaceByName) : undefined;
    }
    const mapped = pathToNodeId.get(entryKey);
    if (mapped !== undefined) {
      return mapped;
    }
    const version = readField(entry, "version");
    if (typeof version === "string" && version.length > 0) {
      const rawName = readField(entry, "name");
      const name = typeof rawName === "string" && rawName.length > 0 ? rawName : depName;
      return `${name}@${stripPeerSuffix(version)}`;
    }
    return undefined;
  };

  const resolveFromBase = (basePath: string, depName: string): string | undefined => {
    let base = basePath === "." ? "" : basePath;
    while (true) {
      const candidate = base === "" ? `node_modules/${depName}` : `${base}/node_modules/${depName}`;
      const entry = entryMap.get(candidate);
      if (entry) {
        const target = resolveEntryTarget(candidate, entry, depName);
        if (target !== undefined) {
          return target;
        }
      }
      if (base === "") {
        break;
      }
      const parent = path.posix.dirname(base);
      base = parent === "." || parent === "/" ? "" : parent;
    }
    return undefined;
  };

  const edges: LockEdge[] = [];
  for (const [key, entry] of entryMap) {
    const fromId = pathToNodeId.get(key);
    if (fromId === undefined) {
      continue;
    }
    addEntryEdges(entry, key, fromId, resolveFromBase, edges);
  }

  const resolveWorkspaceDependency = (query: WorkspaceDependencyQuery): string | undefined => {
    const base = query.workspacePath === "." ? "" : query.workspacePath;
    const resolved = resolveFromBase(base, query.packageName);
    if (resolved !== undefined) {
      return resolved;
    }
    const internal = ctx.workspacesByName.get(query.packageName);
    if (
      internal &&
      (query.range.startsWith("workspace:") ||
        query.range.startsWith("file:") ||
        query.range.startsWith("link:") ||
        query.range === "*")
    ) {
      return internalWorkspaceNodeId(internal);
    }
    return undefined;
  };

  return {
    kind: "npm",
    nodes: [...nodes.values()],
    edges,
    resolveWorkspaceDependency,
    diagnostics,
  };
}

/**
 * Best-effort parser for legacy npm lockfile v1 (`dependencies` tree).
 * Emits a `LOCKFILE_PARTIAL` warning; callers should upgrade to v2/v3.
 */
function parseNpmV1(
  dependencies: Record<string, unknown>,
  ctx: LockfileParseContext,
  diagnostics: DiagnosticRecord[],
): ParsedLockfile {
  const nodes = new Map<string, LockNode>();
  const topMap = new Map<string, string>();

  const topEntries: Array<{ name: string; entry: Record<string, unknown> }> = [];
  for (const name of Object.keys(dependencies).sort(compareText)) {
    const entry = dependencies[name];
    if (!isRecord(entry) || typeof readField(entry, "version") !== "string") {
      continue;
    }
    topEntries.push({ name, entry });
    topMap.set(name, `${name}@${readField(entry, "version")}`);
  }

  const pending: Array<{
    id: string;
    requires: Record<string, unknown>;
    scopes: Array<Map<string, string>>;
  }> = [];

  const stack: Array<{
    name: string;
    entry: Record<string, unknown>;
    parentScopes: Array<Map<string, string>>;
  }> = [];
  for (let index = topEntries.length - 1; index >= 0; index -= 1) {
    const item = topEntries[index];
    if (item) {
      stack.push({ name: item.name, entry: item.entry, parentScopes: [topMap] });
    }
  }

  while (stack.length > 0) {
    const frame = stack.pop();
    if (!frame) {
      break;
    }
    const version = readField(frame.entry, "version");
    if (typeof version !== "string" || version.length === 0) {
      continue;
    }
    const id = `${frame.name}@${version}`;
    const optional =
      readField(frame.entry, "optional") === true || readField(frame.entry, "devOptional") === true;
    const existing = nodes.get(id);
    if (existing) {
      if (optional) {
        existing.isOptionalHint = true;
      }
    } else {
      nodes.set(id, { id, name: frame.name, version, isOptionalHint: optional });
    }

    const ownMap = new Map<string, string>();
    const rawNested = readField(frame.entry, "dependencies");
    const nested = isRecord(rawNested) ? rawNested : {};
    const childNames = Object.keys(nested).sort(compareText).reverse();
    for (const childName of childNames) {
      const childEntry = nested[childName];
      if (!isRecord(childEntry)) {
        continue;
      }
      const childVersion = readField(childEntry, "version");
      if (typeof childVersion !== "string") {
        continue;
      }
      ownMap.set(childName, `${childName}@${childVersion}`);
      stack.push({
        name: childName,
        entry: childEntry,
        parentScopes: [ownMap, ...frame.parentScopes],
      });
    }

    const rawRequires = readField(frame.entry, "requires");
    const requires = isRecord(rawRequires) ? rawRequires : {};
    pending.push({ id, requires, scopes: [ownMap, ...frame.parentScopes] });
  }

  const edges: LockEdge[] = [];
  for (const item of pending) {
    for (const depName of Object.keys(item.requires).sort(compareText)) {
      const rangeValue = item.requires[depName];
      const range = typeof rangeValue === "string" ? rangeValue : "";
      let target: string | undefined;
      for (const scope of item.scopes) {
        const found = scope.get(depName);
        if (found !== undefined) {
          target = found;
          break;
        }
      }
      if (target !== undefined) {
        edges.push({ from: item.id, to: target, kind: "transitive", range });
      }
    }
  }

  const resolveWorkspaceDependency = (query: WorkspaceDependencyQuery): string | undefined => {
    const direct = topMap.get(query.packageName);
    if (direct !== undefined) {
      return direct;
    }
    const internal = ctx.workspacesByName.get(query.packageName);
    if (
      internal &&
      (query.range.startsWith("workspace:") ||
        query.range.startsWith("file:") ||
        query.range.startsWith("link:") ||
        query.range === "*")
    ) {
      return internalWorkspaceNodeId(internal);
    }
    return undefined;
  };

  return {
    kind: "npm",
    nodes: [...nodes.values()],
    edges,
    resolveWorkspaceDependency,
    diagnostics,
  };
}

export function parseNpmLockfile(text: string, ctx: LockfileParseContext): ParsedLockfile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new GraphInputError(
      "INVALID_LOCKFILE",
      `Invalid package-lock.json: ${errorMessage(error)}`,
    );
  }
  if (!isRecord(raw)) {
    throw new GraphInputError(
      "INVALID_LOCKFILE",
      "Invalid package-lock.json: expected a JSON object.",
    );
  }

  const diagnostics: DiagnosticRecord[] = [];
  const rawVersion = readField(raw, "lockfileVersion");
  const versionNumber =
    typeof rawVersion === "number" ? rawVersion : Number(rawVersion ?? Number.NaN);

  const rawPackages = readField(raw, "packages");
  if (isRecord(rawPackages)) {
    if (Number.isFinite(versionNumber) && versionNumber < 2) {
      diagnostics.push({
        code: "LOCKFILE_PARTIAL",
        severity: "warning",
        message:
          "package-lock.json v1 is parsed in partial mode; lockfileVersion 2 or 3 is required for full graph accuracy.",
        file: "package-lock.json",
      });
    }
    return parseNpmPackages(rawPackages, ctx, diagnostics);
  }

  const rawDependencies = readField(raw, "dependencies");
  if (isRecord(rawDependencies)) {
    diagnostics.push({
      code: "LOCKFILE_PARTIAL",
      severity: "warning",
      message:
        'package-lock.json has no "packages" map; parsed the legacy v1 dependency tree in partial mode.',
      file: "package-lock.json",
    });
    return parseNpmV1(rawDependencies, ctx, diagnostics);
  }

  return {
    kind: "npm",
    nodes: [],
    edges: [],
    resolveWorkspaceDependency: () => undefined,
    diagnostics,
  };
}
