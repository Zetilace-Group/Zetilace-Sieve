import path from "node:path";

import { detectCycles } from "./algorithms.js";
import { loadLockfile } from "./lockfiles/index.js";
import { parsePackageKey } from "./lockfiles/shared.js";
import { internalWorkspaceNodeId } from "./lockfiles/types.js";
import type {
  DependencyEdge,
  DependencyGraph,
  DependencyNode,
  DependencySection,
  DiagnosticRecord,
  WorkspaceInfo,
} from "./schema/core.js";
import {
  compareStringArrays,
  compareText,
  compareVersions,
  sortDependencyGraph,
  sortDiagnostics,
  sortDuplicates,
} from "./schema/sort.js";
import { discoverWorkspaces } from "./workspace.js";

const DECLARED_SECTIONS: readonly DependencySection[] = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
];

export interface GraphBuildOptions {
  /** Maximum number of elementary cycles returned (default 256). */
  maxCycles?: number;
  /** Maximum directory depth explored while matching workspace globs (default 8). */
  workspaceMaxDepth?: number;
}

export interface GraphBuildResult {
  rootName: string;
  graph: DependencyGraph;
  diagnostics: DiagnosticRecord[];
}

export interface TracePackageOptions {
  /** Restrict tracing to a single workspace (by name or relative path). */
  workspace?: string;
  /** Maximum number of shortest paths returned (default 5). */
  maxPaths?: number;
}

export interface TracePackageResult {
  packageName: string;
  versions: string[];
  paths: string[][];
}

interface MutableNode {
  id: string;
  name: string;
  version: string;
  isInternal: boolean;
  isOptionalHint: boolean;
  directInWorkspaces: Set<string>;
}

function declaredSectionMap(
  workspace: WorkspaceInfo,
  section: DependencySection,
): Record<string, string> {
  switch (section) {
    case "dependencies":
      return workspace.declaredDependencies;
    case "devDependencies":
      return workspace.declaredDevDependencies;
    case "peerDependencies":
      return workspace.declaredPeerDependencies;
    case "optionalDependencies":
      return workspace.declaredOptionalDependencies;
    default:
      return {};
  }
}

function isWorkspaceRange(range: string): boolean {
  return (
    range === "*" ||
    range.startsWith("workspace:") ||
    range.startsWith("link:") ||
    range.startsWith("file:")
  );
}

function bfsDistances(
  edges: readonly DependencyEdge[],
  origins: readonly string[],
  allow: (edge: DependencyEdge) => boolean,
): Map<string, number> {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    if (!allow(edge)) {
      continue;
    }
    let list = adjacency.get(edge.from);
    if (!list) {
      list = [];
      adjacency.set(edge.from, list);
    }
    list.push(edge.to);
  }
  for (const [node, list] of adjacency) {
    adjacency.set(node, [...new Set(list)].sort(compareText));
  }

  const distances = new Map<string, number>();
  const queue: string[] = [];
  for (const origin of origins) {
    if (!distances.has(origin)) {
      distances.set(origin, 0);
      queue.push(origin);
    }
  }
  let head = 0;
  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    if (current === undefined) {
      break;
    }
    const distance = distances.get(current) ?? 0;
    for (const neighbor of adjacency.get(current) ?? []) {
      if (!distances.has(neighbor)) {
        distances.set(neighbor, distance + 1);
        queue.push(neighbor);
      }
    }
  }
  return distances;
}

/**
 * Builds the deterministic dependency graph for `rootDir`.
 *
 * Discovers the root package and workspaces, parses the detected lockfile,
 * resolves declared dependencies, prunes unreachable lockfile entries, and
 * computes depth, dev-only, optional, duplicate, and cycle metadata.
 */
export function buildDependencyGraph(
  rootDir: string,
  options: GraphBuildOptions = {},
): GraphBuildResult {
  const resolvedRoot = path.resolve(rootDir);
  const discovery = discoverWorkspaces(resolvedRoot, {
    ...(options.workspaceMaxDepth !== undefined ? { maxDepth: options.workspaceMaxDepth } : {}),
  });
  const workspaces = discovery.workspaces;
  const workspacesByPath = new Map(workspaces.map((workspace) => [workspace.path, workspace]));
  const workspacesByName = new Map(workspaces.map((workspace) => [workspace.name, workspace]));

  const parsed = loadLockfile({
    rootDir: resolvedRoot,
    workspacesByPath,
    workspacesByName,
  });

  const nodeMap = new Map<string, MutableNode>();
  const internalIds = new Set<string>();

  for (const workspace of workspaces) {
    const id = internalWorkspaceNodeId(workspace);
    internalIds.add(id);
    nodeMap.set(id, {
      id,
      name: workspace.name,
      version: `workspace:${workspace.path}`,
      isInternal: true,
      isOptionalHint: false,
      directInWorkspaces: new Set<string>(),
    });
  }

  const ensureExternalNode = (id: string): string | undefined => {
    if (internalIds.has(id) || nodeMap.has(id)) {
      return id;
    }
    const parsedId = parsePackageKey(id);
    if (!parsedId) {
      return undefined;
    }
    nodeMap.set(id, {
      id,
      name: parsedId.name,
      version: parsedId.version,
      isInternal: false,
      isOptionalHint: false,
      directInWorkspaces: new Set<string>(),
    });
    return id;
  };

  for (const lockNode of parsed.nodes) {
    if (internalIds.has(lockNode.id)) {
      continue;
    }
    const existing = nodeMap.get(lockNode.id);
    if (existing) {
      if (lockNode.isOptionalHint) {
        existing.isOptionalHint = true;
      }
      continue;
    }
    nodeMap.set(lockNode.id, {
      id: lockNode.id,
      name: lockNode.name,
      version: lockNode.version,
      isInternal: false,
      isOptionalHint: lockNode.isOptionalHint,
      directInWorkspaces: new Set<string>(),
    });
  }

  const edgeMap = new Map<string, DependencyEdge>();
  const addEdge = (from: string, to: string, kind: DependencySection, range?: string): void => {
    const key = `${from}\u0000${to}\u0000${kind}\u0000${range ?? ""}`;
    if (edgeMap.has(key)) {
      return;
    }
    const edge: DependencyEdge = { from, to, kind };
    if (range !== undefined && range.length > 0) {
      edge.range = range;
    }
    edgeMap.set(key, edge);
  };

  for (const workspace of workspaces) {
    const origin = `workspace:${workspace.name}`;
    const ownNodeId = internalWorkspaceNodeId(workspace);
    for (const section of DECLARED_SECTIONS) {
      const declared = declaredSectionMap(workspace, section);
      for (const packageName of Object.keys(declared).sort(compareText)) {
        const range = declared[packageName] ?? "";
        let target = parsed.resolveWorkspaceDependency({
          workspacePath: workspace.path,
          workspaceName: workspace.name,
          packageName,
          range,
          section,
        });
        if (target === undefined && isWorkspaceRange(range)) {
          const internal = workspacesByName.get(packageName);
          if (internal) {
            target = internalWorkspaceNodeId(internal);
          }
        }
        if (target === undefined) {
          continue;
        }
        if (target === ownNodeId) {
          continue;
        }
        if (!internalIds.has(target)) {
          target = ensureExternalNode(target);
          if (target === undefined) {
            continue;
          }
        }
        addEdge(origin, target, section, range);
        nodeMap.get(target)?.directInWorkspaces.add(workspace.name);
      }
    }
  }

  for (const lockEdge of parsed.edges) {
    let fromId = lockEdge.from;
    if (!internalIds.has(fromId)) {
      const ensuredFrom = ensureExternalNode(fromId);
      if (ensuredFrom === undefined) {
        continue;
      }
      fromId = ensuredFrom;
    }
    let toId = lockEdge.to;
    if (!internalIds.has(toId)) {
      const ensuredTo = ensureExternalNode(toId);
      if (ensuredTo === undefined) {
        continue;
      }
      toId = ensuredTo;
    }
    addEdge(fromId, toId, lockEdge.kind, lockEdge.range);
  }

  const allEdges = [...edgeMap.values()];
  const originIds = workspaces.map((workspace) => `workspace:${workspace.name}`);
  const allDistances = bfsDistances(allEdges, originIds, () => true);

  const keptExternalIds = new Set<string>();
  for (const node of nodeMap.values()) {
    if (node.isInternal || allDistances.has(node.id)) {
      keptExternalIds.add(node.id);
    }
  }

  const keptEdges = allEdges.filter(
    (edge) =>
      keptExternalIds.has(edge.to) &&
      (keptExternalIds.has(edge.from) || edge.from.startsWith("workspace:")),
  );

  const origins = new Set(originIds);
  const nonDevDistances = bfsDistances(
    keptEdges,
    originIds,
    (edge) => !(origins.has(edge.from) && edge.kind === "devDependencies"),
  );
  const nonOptionalDistances = bfsDistances(
    keptEdges,
    originIds,
    (edge) => edge.kind !== "optionalDependencies",
  );

  const nodes: DependencyNode[] = [];
  for (const state of nodeMap.values()) {
    if (!keptExternalIds.has(state.id)) {
      continue;
    }
    nodes.push({
      id: state.id,
      name: state.name,
      version: state.version,
      isInternal: state.isInternal,
      isDevOnly: state.isInternal ? false : !nonDevDistances.has(state.id),
      isOptional: state.isInternal
        ? false
        : state.isOptionalHint || !nonOptionalDistances.has(state.id),
      directInWorkspaces: [...state.directInWorkspaces],
      minDepth: state.isInternal ? 0 : (allDistances.get(state.id) ?? 1),
    });
  }

  const nodeEdges = keptEdges.filter(
    (edge) => keptExternalIds.has(edge.from) && keptExternalIds.has(edge.to),
  );
  const cycles = detectCycles(
    [...keptExternalIds],
    nodeEdges.map((edge) => ({ from: edge.from, to: edge.to })),
    options.maxCycles ?? 256,
  );

  const versionsByName = new Map<string, Set<string>>();
  for (const node of nodes) {
    if (node.isInternal) {
      continue;
    }
    let versions = versionsByName.get(node.name);
    if (!versions) {
      versions = new Set<string>();
      versionsByName.set(node.name, versions);
    }
    versions.add(node.version);
  }
  const duplicates = sortDuplicates(
    [...versionsByName.entries()]
      .filter(([, versions]) => versions.size > 1)
      .map(([name, versions]) => ({ name, versions: [...versions] })),
  );

  const graph = sortDependencyGraph({
    lockfile: parsed.kind,
    workspaces,
    nodes,
    edges: keptEdges,
    cycles,
    duplicates,
  });

  return {
    rootName: discovery.rootName,
    graph,
    diagnostics: sortDiagnostics([...discovery.diagnostics, ...parsed.diagnostics]),
  };
}

function buildTraceNeighbors(graph: DependencyGraph): Map<string, string[]> {
  const sets = new Map<string, Set<string>>();
  const add = (from: string, to: string): void => {
    let targets = sets.get(from);
    if (!targets) {
      targets = new Set<string>();
      sets.set(from, targets);
    }
    targets.add(to);
  };

  for (const edge of graph.edges) {
    add(edge.from, edge.to);
  }
  // Internal workspace package nodes inherit their workspace's declared edges,
  // so traces can cross workspace boundaries (A -> B -> B's dependencies).
  for (const workspace of graph.workspaces) {
    const internalId = internalWorkspaceNodeId(workspace);
    const originNeighbors = sets.get(`workspace:${workspace.name}`);
    if (!originNeighbors) {
      continue;
    }
    for (const target of originNeighbors) {
      add(internalId, target);
    }
  }

  const neighbors = new Map<string, string[]>();
  for (const [node, targets] of sets) {
    neighbors.set(node, [...targets].sort(compareText));
  }
  return neighbors;
}

/**
 * Returns shortest dependency chains from workspace roots to every version of
 * `packageName`. Paths start at `workspace:<name>` (or the workspace node when
 * crossing into an internal workspace package) and end at the target node id.
 */
export function tracePackage(
  graph: DependencyGraph,
  packageName: string,
  options: TracePackageOptions = {},
): TracePackageResult {
  const targetNodes = graph.nodes.filter((node) => node.name === packageName);
  const versions = [...new Set(targetNodes.map((node) => node.version))].sort((a, b) => {
    const cmp = compareVersions(a, b);
    return cmp !== 0 ? cmp : compareText(a, b);
  });

  const maxPaths = Math.max(0, Math.floor(options.maxPaths ?? 5));
  if (targetNodes.length === 0 || maxPaths === 0) {
    return { packageName, versions, paths: [] };
  }

  let origins: string[];
  if (options.workspace !== undefined) {
    const workspace = graph.workspaces.find(
      (candidate) => candidate.name === options.workspace || candidate.path === options.workspace,
    );
    if (!workspace) {
      return { packageName, versions, paths: [] };
    }
    origins = [`workspace:${workspace.name}`];
  } else {
    origins = [...new Set(graph.workspaces.map((workspace) => `workspace:${workspace.name}`))].sort(
      compareText,
    );
  }

  const neighbors = buildTraceNeighbors(graph);
  const distances = new Map<string, number>();
  const queue: string[] = [];
  for (const origin of origins) {
    if (!distances.has(origin)) {
      distances.set(origin, 0);
      queue.push(origin);
    }
  }
  let head = 0;
  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    if (current === undefined) {
      break;
    }
    const distance = distances.get(current) ?? 0;
    for (const neighbor of neighbors.get(current) ?? []) {
      if (!distances.has(neighbor)) {
        distances.set(neighbor, distance + 1);
        queue.push(neighbor);
      }
    }
  }

  const predecessors = new Map<string, string[]>();
  for (const [from, targets] of neighbors) {
    const fromDistance = distances.get(from);
    if (fromDistance === undefined) {
      continue;
    }
    for (const to of targets) {
      if (distances.get(to) === fromDistance + 1) {
        let list = predecessors.get(to);
        if (!list) {
          list = [];
          predecessors.set(to, list);
        }
        list.push(from);
      }
    }
  }

  const allPaths: string[][] = [];
  const seenPaths = new Set<string>();

  for (const target of targetNodes) {
    const targetId = target.id;
    if (!distances.has(targetId)) {
      continue;
    }
    const canReach = new Set<string>([targetId]);
    const stack: string[] = [targetId];
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined) {
        break;
      }
      for (const predecessor of predecessors.get(current) ?? []) {
        if (!canReach.has(predecessor)) {
          canReach.add(predecessor);
          stack.push(predecessor);
        }
      }
    }
    if (canReach.size === 0) {
      continue;
    }

    const allowedNeighborsCache = new Map<string, string[]>();
    const allowedNeighbors = (node: string): string[] => {
      const cached = allowedNeighborsCache.get(node);
      if (cached) {
        return cached;
      }
      const nodeDistance = distances.get(node) ?? -1;
      const filtered = (neighbors.get(node) ?? []).filter(
        (candidate) => canReach.has(candidate) && distances.get(candidate) === nodeDistance + 1,
      );
      allowedNeighborsCache.set(node, filtered);
      return filtered;
    };

    let foundForTarget = 0;
    const recordPath = (candidate: readonly string[]): void => {
      const key = candidate.join("\u0000");
      if (seenPaths.has(key)) {
        return;
      }
      seenPaths.add(key);
      allPaths.push([...candidate]);
      foundForTarget += 1;
    };

    for (const origin of origins) {
      if (foundForTarget >= maxPaths) {
        break;
      }
      if (!canReach.has(origin) || distances.get(origin) !== 0) {
        continue;
      }
      const path: string[] = [origin];
      const dfsStack: Array<{ node: string; next: string[]; index: number }> = [
        { node: origin, next: allowedNeighbors(origin), index: 0 },
      ];
      while (dfsStack.length > 0 && foundForTarget < maxPaths) {
        const frame = dfsStack[dfsStack.length - 1];
        if (!frame) {
          break;
        }
        if (frame.index >= frame.next.length) {
          dfsStack.pop();
          path.pop();
          continue;
        }
        const nextNode = frame.next[frame.index];
        frame.index += 1;
        if (nextNode === undefined) {
          continue;
        }
        if (nextNode === targetId) {
          recordPath([...path, nextNode]);
          continue;
        }
        path.push(nextNode);
        dfsStack.push({
          node: nextNode,
          next: allowedNeighbors(nextNode),
          index: 0,
        });
      }
    }
  }

  allPaths.sort(compareStringArrays);
  return {
    packageName,
    versions,
    paths: allPaths.slice(0, maxPaths),
  };
}
