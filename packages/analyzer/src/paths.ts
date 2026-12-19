import path from "node:path";

import type { WorkspaceInfo } from "@zetilace/sieve-graph";
import { compareText } from "@zetilace/sieve-graph";

export function toPosixPath(value: string): string {
  return value.replaceAll("\\", "/");
}

/**
 * Converts an absolute path to a POSIX path relative to `rootDir`.
 * Returns `"."` when both paths refer to the same directory.
 */
export function relativePosixPath(rootDir: string, absolutePath: string): string {
  const relative = toPosixPath(path.relative(rootDir, absolutePath));
  if (relative === "" || relative === ".") {
    return ".";
  }
  return relative.startsWith("./") ? relative.slice(2) : relative;
}

export function normalizeRelativeFile(file: string): string {
  let normalized = toPosixPath(file);
  while (normalized.startsWith("./")) {
    normalized = normalized.slice(2);
  }
  return normalized;
}

export function workspaceMatchesFile(workspacePath: string, file: string): boolean {
  if (workspacePath === "." || workspacePath === "") {
    return true;
  }
  const base = workspacePath.endsWith("/") ? workspacePath.slice(0, -1) : workspacePath;
  return file === base || file.startsWith(`${base}/`);
}

/**
 * Finds the deepest workspace owning a repository-relative file path.
 * Ties are resolved lexicographically by workspace name for determinism.
 */
export function workspaceForFile(
  workspaces: readonly WorkspaceInfo[],
  file: string,
): WorkspaceInfo | undefined {
  const normalized = normalizeRelativeFile(file);
  let best: WorkspaceInfo | undefined;
  let bestDepth = -1;
  for (const workspace of workspaces) {
    if (!workspaceMatchesFile(workspace.path, normalized)) {
      continue;
    }
    const depth = workspace.path === "." ? 0 : workspace.path.length;
    if (
      depth > bestDepth ||
      (depth === bestDepth && (best === undefined || compareText(workspace.name, best.name) < 0))
    ) {
      best = workspace;
      bestDepth = depth;
    }
  }
  return best;
}
