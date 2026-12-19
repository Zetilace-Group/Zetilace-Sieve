import type fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import type { DiagnosticRecord } from "@zetilace/sieve-graph";
import { compareText, sortDiagnostics } from "@zetilace/sieve-graph";

export const DEFAULT_IGNORED_DIRECTORIES = [
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".expo",
  "coverage",
] as const;

export const MAX_SOURCE_FILE_BYTES = 2 * 1024 * 1024;

export const SOURCE_FILE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
] as const;

const SOURCE_EXTENSION_SET = new Set<string>(SOURCE_FILE_EXTENSIONS);

export interface SourceFile {
  /** Repository-relative POSIX path. */
  relativePath: string;
  absolutePath: string;
  size: number;
}

export interface ScanOptions {
  /** Files larger than this are skipped with a `FILE_TOO_LARGE` diagnostic. */
  maxFileSizeBytes?: number;
  /** Extra directory basenames to skip in addition to the built-in ignore list. */
  extraIgnoredDirectories?: readonly string[];
  /** Honor `.gitignore` files in the repository (default `true`). */
  followGitignore?: boolean;
  /**
   * Known workspace paths (POSIX, relative to `rootDir`). When provided,
   * nested directories containing their own `package.json` that are not
   * listed here are treated as foreign projects (for example fixture
   * repositories) and skipped entirely.
   */
  workspacePaths?: readonly string[];
}

export interface ScanResult {
  files: SourceFile[];
  diagnostics: DiagnosticRecord[];
}

interface GitignoreRule {
  baseDir: string;
  regex: RegExp;
  negated: boolean;
  dirOnly: boolean;
}

function escapeRegExpChar(ch: string): string {
  return ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

function globToRegExpSource(pattern: string): string {
  let source = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const ch = pattern[index] ?? "";
    if (ch === "*") {
      if (pattern[index + 1] === "*") {
        index += 1;
        if (pattern[index + 1] === "/") {
          index += 1;
          source += "(?:.*/)?";
        } else {
          source += ".*";
        }
      } else {
        source += "[^/]*";
      }
      continue;
    }
    if (ch === "?") {
      source += "[^/]";
      continue;
    }
    if (ch === "[") {
      const close = pattern.indexOf("]", index + 1);
      if (close !== -1) {
        let content = pattern.slice(index + 1, close);
        if (content.startsWith("!")) {
          content = `^${content.slice(1)}`;
        }
        source += `[${content.replace(/\\/g, "\\\\")}]`;
        index = close;
        continue;
      }
    }
    source += escapeRegExpChar(ch);
  }
  return source;
}

function parseGitignore(content: string, baseDir: string): GitignoreRule[] {
  const rules: GitignoreRule[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }
    let negated = false;
    if (line.startsWith("!")) {
      negated = true;
      line = line.slice(1);
    }
    let dirOnly = false;
    if (line.endsWith("/")) {
      dirOnly = true;
      line = line.slice(0, -1);
    }
    let anchored = false;
    if (line.startsWith("/")) {
      anchored = true;
      line = line.slice(1);
    }
    if (line.length === 0) {
      continue;
    }
    const hasSlash = anchored || line.includes("/");
    const body = globToRegExpSource(line);
    const source = hasSlash ? `^${body}$` : `(?:^|/)${body}$`;
    rules.push({ baseDir, regex: new RegExp(source), negated, dirOnly });
  }
  return rules;
}

function relativeToBase(baseDir: string, relPath: string): string | undefined {
  if (baseDir === ".") {
    return relPath;
  }
  if (relPath === baseDir) {
    return "";
  }
  if (relPath.startsWith(`${baseDir}/`)) {
    return relPath.slice(baseDir.length + 1);
  }
  return undefined;
}

function isIgnored(rules: readonly GitignoreRule[], relPath: string, isDir: boolean): boolean {
  let ignored = false;
  for (const rule of rules) {
    if (rule.dirOnly && !isDir) {
      continue;
    }
    const candidate = relativeToBase(rule.baseDir, relPath);
    if (candidate === undefined || candidate.length === 0) {
      continue;
    }
    if (rule.regex.test(candidate)) {
      ignored = !rule.negated;
    }
  }
  return ignored;
}

function isSourceFile(filename: string): boolean {
  return SOURCE_EXTENSION_SET.has(path.extname(filename).toLowerCase());
}

/**
 * Walks a repository and returns deterministic, sorted source files.
 *
 * Built-in directory ignores take precedence over `.gitignore`; symlinks are
 * skipped so cycles cannot stall the walk. Files above the size limit are
 * omitted and reported via `FILE_TOO_LARGE`.
 */
export async function collectSourceFiles(
  rootDir: string,
  options: ScanOptions = {},
): Promise<ScanResult> {
  const rootAbs = path.resolve(rootDir);
  let rootStats: fs.Stats;
  try {
    rootStats = await fsp.stat(rootAbs);
  } catch (error) {
    throw new Error(`Unable to read scan root ${rootDir}: ${String(error)}`, { cause: error });
  }
  if (!rootStats.isDirectory()) {
    throw new Error(`Scan root is not a directory: ${rootDir}`);
  }

  const ignoredDirs = new Set<string>([
    ...DEFAULT_IGNORED_DIRECTORIES,
    ...(options.extraIgnoredDirectories ?? []),
  ]);
  const maxFileSizeBytes = options.maxFileSizeBytes ?? MAX_SOURCE_FILE_BYTES;
  const followGitignore = options.followGitignore !== false;
  const workspacePaths =
    options.workspacePaths === undefined
      ? undefined
      : new Set(options.workspacePaths.map((entry) => entry.replace(/^\.\//, "")));

  const files: SourceFile[] = [];
  const diagnostics: DiagnosticRecord[] = [];

  const walk = async (
    absoluteDir: string,
    relativeDir: string,
    inheritedRules: readonly GitignoreRule[],
  ): Promise<void> => {
    const rules = [...inheritedRules];
    if (followGitignore) {
      try {
        const gitignore = await fsp.readFile(path.join(absoluteDir, ".gitignore"), "utf8");
        rules.push(...parseGitignore(gitignore, relativeDir));
      } catch {
        // Missing or unreadable .gitignore is fine.
      }
    }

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
      const relativePath = relativeDir === "." ? entry.name : `${relativeDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (ignoredDirs.has(entry.name)) {
          continue;
        }
        if (isIgnored(rules, relativePath, true)) {
          continue;
        }
        if (workspacePaths !== undefined && !workspacePaths.has(relativePath)) {
          try {
            const marker = await fsp.stat(path.join(absoluteDir, entry.name, "package.json"));
            if (marker.isFile()) {
              continue;
            }
          } catch {
            // No package.json marker: keep walking this directory.
          }
        }
        await walk(path.join(absoluteDir, entry.name), relativePath, rules);
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      if (isIgnored(rules, relativePath, false)) {
        continue;
      }
      if (!isSourceFile(entry.name)) {
        continue;
      }
      const absolutePath = path.join(absoluteDir, entry.name);
      let stats: fs.Stats;
      try {
        stats = await fsp.stat(absolutePath);
      } catch {
        continue;
      }
      if (stats.size > maxFileSizeBytes) {
        diagnostics.push({
          code: "FILE_TOO_LARGE",
          severity: "warning",
          message: `Skipped ${relativePath}: ${stats.size} bytes exceeds the ${maxFileSizeBytes} byte limit.`,
          file: relativePath,
        });
        continue;
      }
      files.push({ relativePath, absolutePath, size: stats.size });
    }
  };

  await walk(rootAbs, ".", []);
  files.sort((a, b) => compareText(a.relativePath, b.relativePath));
  return { files, diagnostics: sortDiagnostics(diagnostics) };
}
