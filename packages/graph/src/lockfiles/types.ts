import type {
  DependencySection,
  DiagnosticRecord,
  LockfileKind,
  WorkspaceInfo,
} from "../schema/core.js";

/** A resolved external/lockfile package node. */
export interface LockNode {
  id: string;
  name: string;
  version: string;
  /** True when lockfile metadata marks this package as optional. */
  isOptionalHint: boolean;
}

/** A dependency edge originating from a lockfile package node. */
export interface LockEdge {
  from: string;
  to: string;
  kind: DependencySection;
  range: string;
}

export interface WorkspaceDependencyQuery {
  workspacePath: string;
  workspaceName: string;
  packageName: string;
  range: string;
  section: DependencySection;
}

export interface LockfileParseContext {
  rootDir: string;
  workspacesByPath: ReadonlyMap<string, WorkspaceInfo>;
  workspacesByName: ReadonlyMap<string, WorkspaceInfo>;
}

export interface ParsedLockfile {
  kind: LockfileKind;
  nodes: LockNode[];
  edges: LockEdge[];
  /** Resolves a manifest declaration to a graph node id, if the lockfile covers it. */
  resolveWorkspaceDependency(query: WorkspaceDependencyQuery): string | undefined;
  diagnostics: DiagnosticRecord[];
}

export function internalWorkspaceNodeId(workspace: Pick<WorkspaceInfo, "name" | "path">): string {
  return `${workspace.name}@workspace:${workspace.path}`;
}
