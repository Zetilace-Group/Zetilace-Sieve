import fs from "node:fs";
import path from "node:path";

/** Thrown when a tool input is invalid or escapes the configured workspace root. */
export class McpInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpInputError";
  }
}

export interface WorkspaceContext {
  /** Canonical absolute path of the configured workspace root. */
  readonly rootDir: string;
}

function isWithinRoot(rootDir: string, candidate: string): boolean {
  const relative = path.relative(rootDir, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** Resolves and canonicalizes the configured workspace root. */
export function createWorkspaceContext(rootDir: string = process.cwd()): WorkspaceContext {
  const resolved = path.resolve(rootDir);
  let real: string;
  try {
    real = fs.realpathSync(resolved);
  } catch {
    throw new McpInputError(`Configured workspace root not found: ${rootDir}`);
  }
  let stats: fs.Stats;
  try {
    stats = fs.statSync(real);
  } catch {
    throw new McpInputError(`Configured workspace root not readable: ${rootDir}`);
  }
  if (!stats.isDirectory()) {
    throw new McpInputError(`Configured workspace root is not a directory: ${rootDir}`);
  }
  return { rootDir: real };
}

/**
 * Resolves a user-supplied relative path inside the configured workspace root.
 * Rejects absolute paths, `..` traversal segments, missing paths, and symlink
 * escapes outside the canonical root.
 */
export function resolveContainedPath(context: WorkspaceContext, requestedPath: string): string {
  if (requestedPath.length === 0 || requestedPath.includes("\u0000")) {
    throw new McpInputError("Path must be a non-empty relative path without NUL bytes.");
  }
  if (path.isAbsolute(requestedPath) || /^[A-Za-z]:[\\/]/.test(requestedPath)) {
    throw new McpInputError("Path must be relative to the configured workspace root.");
  }
  if (requestedPath.split(/[\\/]+/).includes("..")) {
    throw new McpInputError(`Path traversal is not allowed: ${requestedPath}`);
  }

  const candidate = path.resolve(context.rootDir, requestedPath);
  if (!isWithinRoot(context.rootDir, candidate)) {
    throw new McpInputError(`Path escapes configured workspace root: ${requestedPath}`);
  }

  let real: string;
  try {
    real = fs.realpathSync(candidate);
  } catch {
    throw new McpInputError(`Path not found within configured workspace root: ${requestedPath}`);
  }
  if (!isWithinRoot(context.rootDir, real)) {
    throw new McpInputError(`Path escapes configured workspace root: ${requestedPath}`);
  }
  return real;
}
