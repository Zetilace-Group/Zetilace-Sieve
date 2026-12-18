import fs from "node:fs";
import path from "node:path";

import { parse as parseYaml } from "yaml";

import { GraphInputError } from "./errors.js";
import type { AdapterId, DiagnosticRecord, WorkspaceInfo } from "./schema/core.js";
import { compareText, sortWorkspaces } from "./schema/sort.js";
import { errorMessage, isRecord, readField } from "./util.js";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".next",
  ".expo",
  ".turbo",
  ".cache",
]);

const DEFAULT_WORKSPACE_DEPTH = 8;

export interface DiscoverWorkspacesOptions {
  /** Maximum directory depth scanned below each workspace glob prefix. */
  maxDepth?: number;
}

export interface WorkspaceDiscovery {
  rootName: string;
  workspaces: WorkspaceInfo[];
  diagnostics: DiagnosticRecord[];
}

function normalizePattern(pattern: string): string {
  let clean = pattern.trim();
  if (clean.startsWith("./")) {
    clean = clean.slice(2);
  }
  return clean.replace(/\/+$/, "");
}

function escapeRegExpChar(ch: string): string {
  return ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

/**
 * Converts a workspace glob (`apps/*`, `packages/**`, `tools/cli`) into an
 * anchored regular expression. Only `*`, `**`, and `?` are special.
 */
export function workspacePatternToRegExp(pattern: string): RegExp {
  const normalized = normalizePattern(pattern);
  let source = "^";
  let index = 0;
  while (index < normalized.length) {
    const ch = normalized[index] ?? "";
    if (ch === "*") {
      if (normalized[index + 1] === "*") {
        index += 2;
        if (normalized[index] === "/") {
          source += "(?:.*/)?";
          index += 1;
        } else {
          source += ".*";
        }
        continue;
      }
      source += "[^/]*";
      index += 1;
      continue;
    }
    if (ch === "?") {
      source += "[^/]";
      index += 1;
      continue;
    }
    source += escapeRegExpChar(ch);
    index += 1;
  }
  source += "$";
  return new RegExp(source);
}

export function matchesWorkspacePattern(relativePath: string, pattern: string): boolean {
  const target = relativePath === "." ? "" : normalizePattern(relativePath);
  const normalized = normalizePattern(pattern);
  if (normalized === "" || normalized === ".") {
    return target === "";
  }
  return workspacePatternToRegExp(normalized).test(target);
}

function matchesAnyPattern(relativePath: string, patterns: readonly string[]): boolean {
  let included = false;
  for (const raw of patterns) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const negated = trimmed.startsWith("!");
    const pattern = negated ? trimmed.slice(1) : trimmed;
    if (matchesWorkspacePattern(relativePath, pattern)) {
      included = !negated;
    }
  }
  return included;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      result.push(item);
    }
  }
  return result;
}

function readManifestWorkspacePatterns(manifest: Record<string, unknown>): string[] {
  const workspaces = readField(manifest, "workspaces");
  if (Array.isArray(workspaces)) {
    return readStringArray(workspaces);
  }
  if (isRecord(workspaces)) {
    return readStringArray(readField(workspaces, "packages"));
  }
  return [];
}

function readPnpmWorkspacePatterns(rootDir: string): string[] {
  const pnpmWorkspaceFile = path.join(rootDir, "pnpm-workspace.yaml");
  if (!fs.existsSync(pnpmWorkspaceFile)) {
    return [];
  }
  let raw: unknown;
  try {
    raw = parseYaml(fs.readFileSync(pnpmWorkspaceFile, "utf8"));
  } catch (error) {
    throw new GraphInputError(
      "INVALID_MANIFEST",
      `Invalid pnpm-workspace.yaml: ${errorMessage(error)}`,
    );
  }
  if (!isRecord(raw)) {
    return [];
  }
  return readStringArray(readField(raw, "packages"));
}

function readDependencyRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) {
    return {};
  }
  const record: Record<string, string> = {};
  for (const key of Object.keys(value).sort(compareText)) {
    const specifier = value[key];
    if (typeof specifier === "string") {
      record[key] = specifier;
    }
  }
  return record;
}

function manifestFileLabel(relativePath: string): string {
  return relativePath === "." ? "package.json" : `${relativePath}/package.json`;
}

function readManifest(absDir: string, relativePath: string): Record<string, unknown> {
  const manifestPath = path.join(absDir, "package.json");
  let text: string;
  try {
    text = fs.readFileSync(manifestPath, "utf8");
  } catch (error) {
    if (relativePath === ".") {
      throw new GraphInputError("MISSING_MANIFEST", `No package.json found in ${absDir}.`, {
        cause: error,
      });
    }
    throw new GraphInputError(
      "MISSING_MANIFEST",
      `Unable to read ${manifestFileLabel(relativePath)}: ${errorMessage(error)}`,
      { cause: error },
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new GraphInputError(
      "INVALID_MANIFEST",
      `Invalid JSON in ${manifestFileLabel(relativePath)}: ${errorMessage(error)}`,
      { cause: error },
    );
  }
  if (!isRecord(parsed)) {
    throw new GraphInputError(
      "INVALID_MANIFEST",
      `Invalid ${manifestFileLabel(relativePath)}: expected a JSON object.`,
    );
  }
  return parsed;
}

function staticPrefix(pattern: string): string {
  const clean = normalizePattern(pattern);
  if (clean === "" || clean === ".") {
    return ".";
  }
  const globIndex = clean.search(/[*?]/);
  if (globIndex === -1) {
    return clean;
  }
  const before = clean.slice(0, globIndex);
  const slash = before.lastIndexOf("/");
  return slash === -1 ? "." : before.slice(0, slash);
}

function collectWorkspaceCandidates(
  rootDir: string,
  patterns: readonly string[],
  maxDepth: number,
): string[] {
  const bases = new Set<string>();
  for (const raw of patterns) {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.startsWith("!")) {
      continue;
    }
    bases.add(staticPrefix(trimmed));
  }

  const found = new Set<string>();
  for (const base of [...bases].sort(compareText)) {
    const baseAbs = base === "." ? rootDir : path.join(rootDir, base);
    let stats: fs.Stats;
    try {
      stats = fs.statSync(baseAbs);
    } catch {
      continue;
    }
    if (!stats.isDirectory()) {
      continue;
    }

    const queue: Array<{ abs: string; rel: string; depth: number }> = [
      { abs: baseAbs, rel: base === "." ? "" : base, depth: 0 },
    ];
    while (queue.length > 0) {
      const current = queue.pop();
      if (!current) {
        break;
      }
      if (current.rel !== "" && fs.existsSync(path.join(current.abs, "package.json"))) {
        found.add(current.rel);
      }
      if (current.depth >= maxDepth) {
        continue;
      }
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(current.abs, { withFileTypes: true });
      } catch {
        continue;
      }
      entries.sort((a, b) => compareText(a.name, b.name));
      for (const entry of entries) {
        if (!entry.isDirectory()) {
          continue;
        }
        if (entry.name.startsWith(".") || IGNORED_DIRS.has(entry.name)) {
          continue;
        }
        const rel = current.rel === "" ? entry.name : `${current.rel}/${entry.name}`;
        queue.push({ abs: path.join(current.abs, entry.name), rel, depth: current.depth + 1 });
      }
    }
  }
  return [...found].sort(compareText);
}

/**
 * Discovers the root package plus npm/Yarn `workspaces` and pnpm
 * `pnpm-workspace.yaml` packages. All paths are POSIX relative to `rootDir`.
 */
export function discoverWorkspaces(
  rootDir: string,
  options: DiscoverWorkspacesOptions = {},
): WorkspaceDiscovery {
  const resolvedRoot = path.resolve(rootDir);
  const maxDepth = Math.max(1, Math.floor(options.maxDepth ?? DEFAULT_WORKSPACE_DEPTH));

  const rootManifest = readManifest(resolvedRoot, ".");
  const rawRootName = readField(rootManifest, "name");
  const rootName =
    typeof rawRootName === "string" && rawRootName.length > 0
      ? rawRootName
      : path.basename(resolvedRoot);

  const patterns = [
    ...readManifestWorkspacePatterns(rootManifest),
    ...readPnpmWorkspacePatterns(resolvedRoot),
  ];

  const workspacePaths = new Set<string>(["."]);
  if (patterns.length > 0) {
    for (const candidate of collectWorkspaceCandidates(resolvedRoot, patterns, maxDepth)) {
      if (matchesAnyPattern(candidate, patterns)) {
        workspacePaths.add(candidate);
      }
    }
  }

  const workspaces: WorkspaceInfo[] = [];
  for (const workspacePath of [...workspacePaths].sort(compareText)) {
    const manifest =
      workspacePath === "."
        ? rootManifest
        : readManifest(path.join(resolvedRoot, workspacePath), workspacePath);
    const rawName = readField(manifest, "name");
    const fallbackName =
      workspacePath === "." ? path.basename(resolvedRoot) : path.posix.basename(workspacePath);
    const name = typeof rawName === "string" && rawName.length > 0 ? rawName : fallbackName;
    workspaces.push({
      name,
      path: workspacePath,
      adapters: [] as AdapterId[],
      declaredDependencies: readDependencyRecord(readField(manifest, "dependencies")),
      declaredDevDependencies: readDependencyRecord(readField(manifest, "devDependencies")),
      declaredPeerDependencies: readDependencyRecord(readField(manifest, "peerDependencies")),
      declaredOptionalDependencies: readDependencyRecord(
        readField(manifest, "optionalDependencies"),
      ),
    });
  }

  const diagnostics: DiagnosticRecord[] = [];
  return {
    rootName,
    workspaces: sortWorkspaces(workspaces),
    diagnostics,
  };
}
