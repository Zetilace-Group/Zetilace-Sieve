import { GraphInputError } from "../errors.js";
import type { DependencySection, DiagnosticRecord } from "../schema/core.js";
import { compareText } from "../schema/sort.js";
import { errorMessage, isRecord, readField } from "../util.js";
import {
  pickVersionForRange,
  splitNameAndRest,
  stripJsonComments,
  stripPeerSuffix,
} from "./shared.js";
import {
  internalWorkspaceNodeId,
  type LockEdge,
  type LockfileParseContext,
  type LockNode,
  type ParsedLockfile,
  type WorkspaceDependencyQuery,
} from "./types.js";

export function parseBunLockfile(text: string, ctx: LockfileParseContext): ParsedLockfile {
  let raw: unknown;
  try {
    raw = JSON.parse(stripJsonComments(text));
  } catch (error) {
    throw new GraphInputError("INVALID_LOCKFILE", `Invalid bun.lock: ${errorMessage(error)}`);
  }
  if (!isRecord(raw)) {
    throw new GraphInputError("INVALID_LOCKFILE", "Invalid bun.lock: expected a JSONC object.");
  }

  const diagnostics: DiagnosticRecord[] = [];
  const nodes = new Map<string, LockNode>();
  const byName = new Map<string, Set<string>>();
  const edges: LockEdge[] = [];
  const entries: Array<{ nodeId: string; metadata: Record<string, unknown> }> = [];

  const rawPackages = readField(raw, "packages");
  if (isRecord(rawPackages)) {
    for (const key of Object.keys(rawPackages).sort(compareText)) {
      const value = rawPackages[key];
      if (!Array.isArray(value) || value.length === 0) {
        continue;
      }
      const resolution = value[0];
      if (typeof resolution !== "string") {
        continue;
      }
      const split = splitNameAndRest(resolution);
      if (!split) {
        continue;
      }
      const name = split.name;
      let rest = split.rest;
      if (rest.startsWith("workspace:") || rest.startsWith("link:") || rest.startsWith("file:")) {
        // Workspace/link entries are resolved against discovered workspaces.
        continue;
      }
      if (rest.startsWith("npm:")) {
        rest = rest.slice("npm:".length);
      }
      const version = stripPeerSuffix(rest);
      if (version.length === 0) {
        continue;
      }
      const id = `${name}@${version}`;
      const rawMetadata = value[2];
      const metadata = isRecord(rawMetadata) ? rawMetadata : {};
      if (!nodes.has(id)) {
        nodes.set(id, {
          id,
          name,
          version,
          isOptionalHint: readField(metadata, "optional") === true,
        });
      }
      let ids = byName.get(name);
      if (!ids) {
        ids = new Set<string>();
        byName.set(name, ids);
      }
      ids.add(id);
      entries.push({ nodeId: id, metadata });
    }
  }

  const resolveByName = (packageName: string, range: string): string | undefined => {
    const ids = byName.get(packageName);
    if (ids) {
      const versions: string[] = [];
      for (const id of ids) {
        const node = nodes.get(id);
        if (node) {
          versions.push(node.version);
        }
      }
      const picked = pickVersionForRange(versions, range);
      if (picked !== undefined) {
        return `${packageName}@${picked}`;
      }
    }
    const internal = ctx.workspacesByName.get(packageName);
    if (
      internal &&
      (range.startsWith("workspace:") ||
        range.startsWith("file:") ||
        range.startsWith("link:") ||
        range === "*")
    ) {
      return internalWorkspaceNodeId(internal);
    }
    return undefined;
  };

  const edgeSections: ReadonlyArray<readonly [string, DependencySection]> = [
    ["dependencies", "transitive"],
    ["optionalDependencies", "optionalDependencies"],
  ];
  for (const { nodeId, metadata } of entries) {
    for (const [field, kind] of edgeSections) {
      const deps = metadata[field];
      if (!isRecord(deps)) {
        continue;
      }
      for (const depName of Object.keys(deps).sort(compareText)) {
        const rawRange = deps[depName];
        const range = typeof rawRange === "string" ? rawRange : "";
        if (range.length === 0) {
          continue;
        }
        const target = resolveByName(depName, range);
        if (target !== undefined) {
          edges.push({ from: nodeId, to: target, kind, range });
        }
      }
    }
  }

  const resolveWorkspaceDependency = (query: WorkspaceDependencyQuery): string | undefined => {
    const direct = resolveByName(query.packageName, query.range);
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
    kind: "bun-text",
    nodes: [...nodes.values()],
    edges,
    resolveWorkspaceDependency,
    diagnostics,
  };
}
