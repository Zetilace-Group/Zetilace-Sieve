import type { WorkspaceInfo } from "@zetilace/sieve-graph";
import { compareText } from "@zetilace/sieve-graph";

import type { NonImportUsage } from "./types.js";

export interface TextLocation {
  line: number;
  column: number;
  /** Zero-based string index, or `-1` when not found. */
  index: number;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function toPosix(value: string): string {
  return value.replaceAll("\\", "/");
}

/**
 * Converts a repository-relative path to a path relative to the workspace
 * directory, or `undefined` when the file is outside the workspace.
 */
export function workspaceRelativePath(workspacePath: string, file: string): string | undefined {
  const normalizedWorkspace = toPosix(workspacePath) === "" ? "." : toPosix(workspacePath);
  const normalizedFile = toPosix(file).replace(/^\.\//, "");
  if (normalizedWorkspace === ".") {
    return normalizedFile;
  }
  const base = normalizedWorkspace.endsWith("/")
    ? normalizedWorkspace.slice(0, -1)
    : normalizedWorkspace;
  if (normalizedFile === base) {
    return "";
  }
  if (normalizedFile.startsWith(`${base}/`)) {
    return normalizedFile.slice(base.length + 1);
  }
  return undefined;
}

/** Joins a workspace path with a workspace-relative file path. */
export function workspaceFilePath(workspacePath: string, relativePath: string): string {
  const normalized = toPosix(relativePath).replace(/^\.\//, "");
  const normalizedWorkspace = toPosix(workspacePath) === "" ? "." : toPosix(workspacePath);
  if (normalizedWorkspace === ".") {
    return normalized;
  }
  const base = normalizedWorkspace.endsWith("/")
    ? normalizedWorkspace.slice(0, -1)
    : normalizedWorkspace;
  return normalized.length === 0 ? base : `${base}/${normalized}`;
}

export function basename(file: string): string {
  const posix = toPosix(file);
  const index = posix.lastIndexOf("/");
  return index === -1 ? posix : posix.slice(index + 1);
}

/** Strips a JS/TS source extension (including `.d.ts`) from a filename. */
export function withoutSourceExtension(name: string): string {
  return name.replace(/\.(?:d\.)?[cm]?[jt]sx?$/i, "");
}

export function isSourceFile(name: string): boolean {
  return /\.(?:d\.)?[cm]?[jt]sx?$/i.test(name);
}

const CONFIG_NAME_PATTERNS: readonly RegExp[] = [
  /^tsconfig(?:\.[^/]+)?\.json$/i,
  /^jsconfig(?:\.[^/]+)?\.json$/i,
  /^[a-z0-9.-]+\.config\.(?:[cm]?[jt]s|json)$/i,
  /^\.[a-z0-9.-]+rc(?:\.[a-z0-9.]+)?$/i,
  /^biome\.jsonc?$/i,
  /^app\.json$/i,
  /^next-env\.d\.ts$/i,
  /^expo-module\.config\.json$/i,
];

export function isConfigFileName(name: string): boolean {
  return CONFIG_NAME_PATTERNS.some((pattern) => pattern.test(name));
}

/** Returns the line/column of the first occurrence of `needle` in `text`. */
export function locateText(text: string, needle: string, fromIndex = 0): TextLocation {
  if (needle.length === 0) {
    return { line: 1, column: 1, index: -1 };
  }
  const index = text.indexOf(needle, Math.max(0, fromIndex));
  if (index === -1) {
    return { line: 1, column: 1, index: -1 };
  }
  const before = text.slice(0, index);
  const lastNewline = before.lastIndexOf("\n");
  return {
    line: before.split("\n").length,
    column: index - lastNewline,
    index,
  };
}

/** Locates a JSON string value using double quotes, then single quotes, then raw text. */
export function locateStringValue(text: string, value: string, fromIndex = 0): TextLocation {
  for (const candidate of [`"${value}"`, `'${value}'`, value]) {
    const location = locateText(text, candidate, fromIndex);
    if (location.index !== -1) {
      return location;
    }
  }
  return { line: 1, column: 1, index: -1 };
}

/** Strips `//` and block comments from JSONC while respecting string literals. */
function stripJsonComments(input: string): string {
  let output = "";
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;
  for (let index = 0; index < input.length; index += 1) {
    const ch = input[index] ?? "";
    const next = input[index + 1] ?? "";
    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        output += ch;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        index += 1;
      }
      continue;
    }
    if (inString) {
      output += ch;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      output += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      index += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      index += 1;
      continue;
    }
    output += ch;
  }
  return output;
}

function stripTrailingCommas(input: string): string {
  let output = "";
  let inString = false;
  let escaped = false;
  for (let index = 0; index < input.length; index += 1) {
    const ch = input[index] ?? "";
    if (inString) {
      output += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      output += ch;
      continue;
    }
    if (ch === ",") {
      let lookahead = index + 1;
      while (lookahead < input.length && /\s/.test(input[lookahead] ?? "")) {
        lookahead += 1;
      }
      const next = input[lookahead];
      if (next === "}" || next === "]") {
        continue;
      }
    }
    output += ch;
  }
  return output;
}

/** Parses JSONC (comments and trailing commas) into an unknown value. */
export function parseJsonc(text: string): unknown {
  return JSON.parse(stripTrailingCommas(stripJsonComments(text)));
}

export function declaredPackageNames(workspace: WorkspaceInfo): Set<string> {
  const names = new Set<string>();
  const records: ReadonlyArray<Readonly<Record<string, string>>> = [
    workspace.declaredDependencies,
    workspace.declaredDevDependencies,
    workspace.declaredPeerDependencies,
    workspace.declaredOptionalDependencies,
  ];
  for (const record of records) {
    for (const name of Object.keys(record)) {
      names.add(name);
    }
  }
  return names;
}

export function isDeclared(declared: ReadonlySet<string>, packageName: string): boolean {
  return declared.has(packageName);
}

export function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)];
}

export function uniqueSortedStrings(values: readonly string[]): string[] {
  return uniqueStrings(values).sort(compareText);
}

/** Splits a shell command line into deterministic segments. */
export function splitCommandSegments(command: string): string[] {
  return command
    .split(/&&|\|\||[;|\n]/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

/** Returns the first non-flag, non-env-assignment token of a command segment. */
export function firstCommandToken(segment: string): string | undefined {
  const tokens = segment.trim().split(/\s+/);
  for (const rawToken of tokens) {
    const token = rawToken.replace(/^["']|["']$/g, "");
    if (token.length === 0) {
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      continue;
    }
    if (token.startsWith("-")) {
      continue;
    }
    return token;
  }
  return undefined;
}

function nonImportUsageKey(usage: NonImportUsage): string {
  return [
    usage.file,
    String(usage.line),
    String(usage.column),
    usage.specifier,
    usage.packageName,
    usage.importKind,
    usage.proof,
    usage.boundary,
    usage.adapter,
    usage.note ?? "",
  ].join("\u0000");
}

export function dedupeNonImportUsages(usages: readonly NonImportUsage[]): NonImportUsage[] {
  const unique = new Map<string, NonImportUsage>();
  for (const usage of usages) {
    unique.set(nonImportUsageKey(usage), usage);
  }
  return [...unique.values()];
}

export function sortNonImportUsages(usages: readonly NonImportUsage[]): NonImportUsage[] {
  return [...usages].sort((a, b) => {
    const byFile = compareText(a.file, b.file);
    if (byFile !== 0) {
      return byFile;
    }
    const byLine = a.line - b.line;
    if (byLine !== 0) {
      return byLine;
    }
    const byColumn = a.column - b.column;
    if (byColumn !== 0) {
      return byColumn;
    }
    const byPackage = compareText(a.packageName, b.packageName);
    if (byPackage !== 0) {
      return byPackage;
    }
    const bySpecifier = compareText(a.specifier, b.specifier);
    if (bySpecifier !== 0) {
      return bySpecifier;
    }
    const byKind = compareText(a.importKind, b.importKind);
    if (byKind !== 0) {
      return byKind;
    }
    const byProof = compareText(a.proof, b.proof);
    if (byProof !== 0) {
      return byProof;
    }
    const byBoundary = compareText(a.boundary, b.boundary);
    if (byBoundary !== 0) {
      return byBoundary;
    }
    const byAdapter = compareText(a.adapter, b.adapter);
    if (byAdapter !== 0) {
      return byAdapter;
    }
    return compareText(a.note ?? "", b.note ?? "");
  });
}
