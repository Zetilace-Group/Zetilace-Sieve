import { parse as parseYaml } from "yaml";

import { GraphInputError } from "../errors.js";
import type { DependencySection, DiagnosticRecord } from "../schema/core.js";
import { compareText } from "../schema/sort.js";
import { errorMessage, isRecord, readField } from "../util.js";
import {
  normalizeWorkspacePath,
  pickVersionForRange,
  resolveRelativeWorkspacePath,
  splitNameAndRest,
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

type YarnResolution =
  { kind: "external"; name: string; version: string } | { kind: "internal"; nodeId: string };

function parseBerryResolution(
  resolution: string,
  versionField: string | undefined,
  ctx: LockfileParseContext,
): YarnResolution | null {
  const split = splitNameAndRest(resolution);
  if (!split) {
    return null;
  }
  const { name, rest } = split;
  if (rest.startsWith("workspace:")) {
    const rawPath = rest.slice("workspace:".length);
    const wsPath = normalizeWorkspacePath(rawPath === "" ? "." : rawPath);
    const workspace = ctx.workspacesByPath.get(wsPath) ?? ctx.workspacesByName.get(name);
    return workspace ? { kind: "internal", nodeId: internalWorkspaceNodeId(workspace) } : null;
  }
  let rawVersion = versionField;
  if (rawVersion === undefined) {
    let tail = rest;
    const hashIndex = tail.indexOf("#");
    if (hashIndex !== -1) {
      tail = tail.slice(hashIndex + 1);
    }
    const colonIndex = tail.indexOf(":");
    rawVersion = colonIndex !== -1 ? tail.slice(colonIndex + 1) : tail;
  }
  const version = stripPeerSuffix(rawVersion.replace(/^npm:/, ""));
  if (version.length === 0) {
    return null;
  }
  return { kind: "external", name, version };
}

function parseYarnBerry(
  text: string,
  ctx: LockfileParseContext,
  diagnostics: DiagnosticRecord[],
): ParsedLockfile {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    throw new GraphInputError("INVALID_LOCKFILE", `Invalid yarn.lock: ${errorMessage(error)}`);
  }
  if (!isRecord(raw)) {
    throw new GraphInputError("INVALID_LOCKFILE", "Invalid yarn.lock: expected a YAML mapping.");
  }

  const nodes = new Map<string, LockNode>();
  const descriptorIndex = new Map<string, string>();
  const byName = new Map<string, Set<string>>();
  const entryRecords: Array<{ nodeId: string; entry: Record<string, unknown> }> = [];

  for (const rawKey of Object.keys(raw).sort(compareText)) {
    if (rawKey === "__metadata") {
      continue;
    }
    const rawEntry = raw[rawKey];
    if (!isRecord(rawEntry)) {
      continue;
    }
    const resolutionValue = readField(rawEntry, "resolution");
    const resolution = typeof resolutionValue === "string" ? resolutionValue : undefined;
    const versionValue = readField(rawEntry, "version");
    const versionField = typeof versionValue === "string" ? versionValue : undefined;
    const descriptors = rawKey
      .split(",")
      .map((part) => part.trim().replace(/^"|"$/g, ""))
      .filter((part) => part.length > 0);

    if (resolution === undefined) {
      continue;
    }
    const parsedResolution = parseBerryResolution(resolution, versionField, ctx);
    if (!parsedResolution) {
      continue;
    }

    let targetId: string;
    if (parsedResolution.kind === "internal") {
      targetId = parsedResolution.nodeId;
    } else {
      targetId = `${parsedResolution.name}@${parsedResolution.version}`;
      if (!nodes.has(targetId)) {
        nodes.set(targetId, {
          id: targetId,
          name: parsedResolution.name,
          version: parsedResolution.version,
          isOptionalHint: false,
        });
      }
      let ids = byName.get(parsedResolution.name);
      if (!ids) {
        ids = new Set<string>();
        byName.set(parsedResolution.name, ids);
      }
      ids.add(targetId);
      entryRecords.push({ nodeId: targetId, entry: rawEntry });
    }

    for (const descriptor of descriptors) {
      descriptorIndex.set(descriptor, targetId);
    }
  }

  const resolveRef = (
    packageName: string,
    range: string,
    fromWorkspacePath?: string,
  ): string | undefined => {
    if (range.startsWith("workspace:")) {
      const direct = descriptorIndex.get(`${packageName}@${range}`);
      if (direct !== undefined) {
        return direct;
      }
      const ref = range.slice("workspace:".length);
      if (ref.startsWith(".")) {
        const targetPath = resolveRelativeWorkspacePath(fromWorkspacePath ?? ".", ref);
        const workspace = ctx.workspacesByPath.get(targetPath);
        if (workspace) {
          return internalWorkspaceNodeId(workspace);
        }
      } else if (ref !== "*" && ref !== "^" && ref !== "~") {
        const workspace = ctx.workspacesByPath.get(normalizeWorkspacePath(ref));
        if (workspace) {
          return internalWorkspaceNodeId(workspace);
        }
      }
      const internal = ctx.workspacesByName.get(packageName);
      if (internal) {
        return internalWorkspaceNodeId(internal);
      }
    }

    const candidateKeys = range.startsWith("npm:")
      ? [`${packageName}@${range}`]
      : [`${packageName}@${range}`, `${packageName}@npm:${range}`];
    for (const key of candidateKeys) {
      const direct = descriptorIndex.get(key);
      if (direct !== undefined) {
        return direct;
      }
    }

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

  const edges: LockEdge[] = [];
  const edgeSections: ReadonlyArray<readonly [string, DependencySection]> = [
    ["dependencies", "transitive"],
    ["optionalDependencies", "optionalDependencies"],
  ];
  for (const { nodeId, entry } of entryRecords) {
    for (const [field, kind] of edgeSections) {
      const deps = entry[field];
      if (!isRecord(deps)) {
        continue;
      }
      for (const depName of Object.keys(deps).sort(compareText)) {
        const rawRange = deps[depName];
        const range = typeof rawRange === "string" ? rawRange : "";
        if (range.length === 0) {
          continue;
        }
        const target = resolveRef(depName, range);
        if (target !== undefined) {
          edges.push({ from: nodeId, to: target, kind, range });
        }
      }
    }
  }

  const resolveWorkspaceDependency = (query: WorkspaceDependencyQuery): string | undefined =>
    resolveRef(query.packageName, query.range, query.workspacePath);

  return {
    kind: "yarn-berry",
    nodes: [...nodes.values()],
    edges,
    resolveWorkspaceDependency,
    diagnostics,
  };
}

interface ClassicBlock {
  descriptors: string[];
  version: string | undefined;
  dependencies: Record<string, string>;
  optionalDependencies: Record<string, string>;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function splitClassicDescriptors(header: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuotes = false;
  for (const ch of header) {
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "," && !inQuotes) {
      if (current.trim().length > 0) {
        parts.push(current.trim());
      }
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0) {
    parts.push(current.trim());
  }
  return parts;
}

function parseClassicDependencyLine(line: string): { name: string; range: string } | null {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return null;
  }
  let name: string;
  let rest: string;
  if (trimmed.startsWith('"')) {
    const end = trimmed.indexOf('"', 1);
    if (end === -1) {
      return null;
    }
    name = trimmed.slice(1, end);
    rest = trimmed.slice(end + 1).trim();
  } else {
    const space = trimmed.search(/\s/);
    if (space === -1) {
      return null;
    }
    name = trimmed.slice(0, space);
    rest = trimmed.slice(space + 1).trim();
  }
  const range = unquote(rest);
  if (name.length === 0 || range.length === 0) {
    return null;
  }
  return { name, range };
}

function isClassicYarnLock(text: string): boolean {
  if (/^#\s*yarn lockfile v1\b/m.test(text)) {
    return true;
  }
  if (/^__metadata:\s*$/m.test(text)) {
    return false;
  }
  return /^ {2}version\s+"/m.test(text);
}

function parseYarnClassic(
  text: string,
  ctx: LockfileParseContext,
  diagnostics: DiagnosticRecord[],
): ParsedLockfile {
  const blocks: ClassicBlock[] = [];
  let current: ClassicBlock | null = null;
  let section: "dependencies" | "optionalDependencies" | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.startsWith("#") || rawLine.trim().length === 0) {
      continue;
    }
    const indentMatch = /^(\s*)/.exec(rawLine);
    const indent = indentMatch?.[1]?.length ?? 0;
    const trimmed = rawLine.trim();

    if (indent === 0) {
      if (!trimmed.endsWith(":")) {
        current = null;
        section = null;
        continue;
      }
      const header = trimmed.slice(0, -1).trim();
      current = {
        descriptors: splitClassicDescriptors(header),
        version: undefined,
        dependencies: {},
        optionalDependencies: {},
      };
      blocks.push(current);
      section = null;
      continue;
    }
    if (!current) {
      continue;
    }
    if (indent === 2) {
      if (trimmed === "dependencies:") {
        section = "dependencies";
        continue;
      }
      if (trimmed === "optionalDependencies:") {
        section = "optionalDependencies";
        continue;
      }
      section = null;
      if (trimmed.startsWith("version ")) {
        current.version = unquote(trimmed.slice("version ".length).trim());
      }
      continue;
    }
    if (section !== null) {
      const parsed = parseClassicDependencyLine(trimmed);
      if (parsed) {
        current[section][parsed.name] = parsed.range;
      }
    }
  }

  const nodes = new Map<string, LockNode>();
  const descriptorIndex = new Map<string, string>();
  const byName = new Map<string, Set<string>>();
  const entries: Array<{ block: ClassicBlock; nodeId: string }> = [];

  for (const block of blocks) {
    const firstDescriptor = block.descriptors[0];
    if (firstDescriptor === undefined || block.version === undefined) {
      continue;
    }
    const split = splitNameAndRest(firstDescriptor);
    if (!split) {
      continue;
    }
    const name = split.name;
    const version = stripPeerSuffix(block.version);
    const id = `${name}@${version}`;
    if (!nodes.has(id)) {
      nodes.set(id, { id, name, version, isOptionalHint: false });
    }
    let ids = byName.get(name);
    if (!ids) {
      ids = new Set<string>();
      byName.set(name, ids);
    }
    ids.add(id);
    for (const descriptor of block.descriptors) {
      descriptorIndex.set(descriptor, id);
    }
    entries.push({ block, nodeId: id });
  }

  const resolveRef = (packageName: string, range: string): string | undefined => {
    const direct = descriptorIndex.get(`${packageName}@${range}`);
    if (direct !== undefined) {
      return direct;
    }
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

  const edges: LockEdge[] = [];
  for (const { block, nodeId } of entries) {
    const fields: ReadonlyArray<readonly [Record<string, string>, DependencySection]> = [
      [block.dependencies, "transitive"],
      [block.optionalDependencies, "optionalDependencies"],
    ];
    for (const [deps, kind] of fields) {
      for (const depName of Object.keys(deps).sort(compareText)) {
        const range = deps[depName];
        if (range === undefined) {
          continue;
        }
        const target = resolveRef(depName, range);
        if (target !== undefined) {
          edges.push({ from: nodeId, to: target, kind, range });
        }
      }
    }
  }

  const resolveWorkspaceDependency = (query: WorkspaceDependencyQuery): string | undefined =>
    resolveRef(query.packageName, query.range);

  return {
    kind: "yarn-v1",
    nodes: [...nodes.values()],
    edges,
    resolveWorkspaceDependency,
    diagnostics,
  };
}

export function parseYarnLockfile(text: string, ctx: LockfileParseContext): ParsedLockfile {
  const diagnostics: DiagnosticRecord[] = [];
  if (isClassicYarnLock(text)) {
    return parseYarnClassic(text, ctx, diagnostics);
  }
  return parseYarnBerry(text, ctx, diagnostics);
}
