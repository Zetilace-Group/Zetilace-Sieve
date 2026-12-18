import path from "node:path";

import { compareText, compareVersions } from "../schema/sort.js";

export const DEPENDENCY_SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

/**
 * Strips a pnpm/Yarn peer-resolution suffix: `19.3.1(react@19.3.1)` → `19.3.1`.
 */
export function stripPeerSuffix(version: string): string {
  const paren = version.indexOf("(");
  return paren === -1 ? version : version.slice(0, paren);
}

/**
 * Splits `name@rest` (scoped or unscoped) at the version/range separator.
 * Returns `null` when no separator is present.
 */
export function splitNameAndRest(value: string): { name: string; rest: string } | null {
  const at = value.indexOf("@", 1);
  if (at <= 0 || at === value.length - 1) {
    return null;
  }
  const name = value.slice(0, at);
  const rest = value.slice(at + 1);
  if (name.length === 0 || rest.length === 0) {
    return null;
  }
  return { name, rest };
}

/**
 * Parses a lockfile package key such as `debug@4.4.3`, `/ms@2.1.3`, or
 * `react-dom@19.3.1(react@19.3.1)` into name and base version.
 */
export function parsePackageKey(key: string): { name: string; version: string } | null {
  const cleaned = key.startsWith("/") ? key.slice(1) : key;
  const split = splitNameAndRest(cleaned);
  if (!split) {
    return null;
  }
  const version = stripPeerSuffix(split.rest);
  if (version.length === 0) {
    return null;
  }
  return { name: split.name, version };
}

/**
 * Resolves a path relative to a workspace directory and returns a normalized
 * POSIX path from the repository root (`"."` for the root itself).
 */
export function resolveRelativeWorkspacePath(fromWorkspacePath: string, target: string): string {
  const base = fromWorkspacePath === "." || fromWorkspacePath === "" ? "" : fromWorkspacePath;
  const joined = base === "" ? target : `${base}/${target}`;
  const normalized = path.posix.normalize(joined);
  if (normalized === "" || normalized === "./") {
    return ".";
  }
  const withoutTrailing = normalized.replace(/\/+$/, "");
  return withoutTrailing === "" ? "." : withoutTrailing;
}

export function normalizeWorkspacePath(value: string): string {
  if (value === "" || value === "." || value === "./") {
    return ".";
  }
  const withoutDot = value.startsWith("./") ? value.slice(2) : value;
  const normalized = path.posix.normalize(withoutDot).replace(/\/+$/, "");
  return normalized === "" ? "." : normalized;
}

function parseVersionTriplet(value: string): [number, number, number] | null {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(value);
  if (!match) {
    return null;
  }
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

function compareTriplets(a: [number, number, number], b: [number, number, number]): number {
  for (let index = 0; index < 3; index += 1) {
    const left = a[index] ?? 0;
    const right = b[index] ?? 0;
    if (left !== right) {
      return left < right ? -1 : 1;
    }
  }
  return 0;
}

function satisfiesComparator(version: string, comparator: string): boolean {
  const trimmed = comparator.trim();
  if (trimmed === "" || trimmed === "*" || trimmed === "x" || trimmed === "latest") {
    return true;
  }
  const parsedVersion = parseVersionTriplet(version);
  if (!parsedVersion) {
    return trimmed === version;
  }
  if (
    trimmed.startsWith("workspace:") ||
    trimmed.startsWith("link:") ||
    trimmed.startsWith("file:") ||
    trimmed.startsWith("portal:")
  ) {
    return true;
  }
  if (trimmed.startsWith("^")) {
    const base = parseVersionTriplet(trimmed.slice(1));
    if (!base) {
      return false;
    }
    if (compareTriplets(parsedVersion, base) < 0) {
      return false;
    }
    if (base[0] > 0) {
      return parsedVersion[0] === base[0];
    }
    if (base[1] > 0) {
      return parsedVersion[0] === 0 && parsedVersion[1] === base[1];
    }
    return parsedVersion[0] === 0 && parsedVersion[1] === 0 && parsedVersion[2] === base[2];
  }
  if (trimmed.startsWith("~")) {
    const base = parseVersionTriplet(trimmed.slice(1));
    if (!base) {
      return false;
    }
    return (
      compareTriplets(parsedVersion, base) >= 0 &&
      parsedVersion[0] === base[0] &&
      parsedVersion[1] === base[1]
    );
  }
  if (trimmed.startsWith(">=")) {
    const base = parseVersionTriplet(trimmed.slice(2));
    return base !== null && compareTriplets(parsedVersion, base) >= 0;
  }
  if (trimmed.startsWith(">")) {
    const base = parseVersionTriplet(trimmed.slice(1));
    return base !== null && compareTriplets(parsedVersion, base) > 0;
  }
  if (trimmed.startsWith("<=")) {
    const base = parseVersionTriplet(trimmed.slice(2));
    return base !== null && compareTriplets(parsedVersion, base) <= 0;
  }
  if (trimmed.startsWith("<")) {
    const base = parseVersionTriplet(trimmed.slice(1));
    return base !== null && compareTriplets(parsedVersion, base) < 0;
  }
  if (trimmed.includes(" - ")) {
    const [low, high] = trimmed.split(" - ");
    if (low === undefined || high === undefined) {
      return false;
    }
    const lowBase = parseVersionTriplet(low);
    const highBase = parseVersionTriplet(high);
    return (
      lowBase !== null &&
      highBase !== null &&
      compareTriplets(parsedVersion, lowBase) >= 0 &&
      compareTriplets(parsedVersion, highBase) <= 0
    );
  }
  const base = parseVersionTriplet(trimmed);
  if (!base) {
    return trimmed === version;
  }
  return compareTriplets(parsedVersion, base) === 0;
}

/**
 * Small, dependency-free semver range check for lockfile range matching.
 * Handles exact versions, `^`, `~`, `*`, comparison operators, hyphen ranges,
 * and `||` unions. It is intentionally conservative: unknown formats only
 * match an exact version string.
 */
export function satisfiesLooseRange(version: string, range: string): boolean {
  let normalized = range.trim();
  if (normalized.includes("||")) {
    return normalized.split("||").some((part) => satisfiesLooseRange(version, part.trim()));
  }
  if (normalized.startsWith("npm:")) {
    const body = normalized.slice(4);
    // npm alias: `npm:other@^1.0.0` — compare against the aliased version tail.
    const aliased = splitNameAndRest(body);
    normalized = aliased ? aliased.rest : body;
  }
  return satisfiesComparator(version, normalized);
}

/**
 * Picks the highest version satisfying a range (or `undefined` when none do).
 */
export function pickVersionForRange(
  versions: readonly string[],
  range: string,
): string | undefined {
  const matches = versions
    .filter((version) => satisfiesLooseRange(version, range))
    .sort((a, b) => {
      const cmp = compareVersions(a, b);
      return cmp !== 0 ? cmp : compareText(a, b);
    });
  return matches[matches.length - 1];
}

/**
 * Strips JSONC line/block comments outside strings and removes trailing commas
 * before `}` or `]`. Used for Bun text lockfiles (`bun.lock`).
 */
export function stripJsonComments(input: string): string {
  let withoutComments = "";
  let inString = false;
  let escaped = false;
  let index = 0;

  while (index < input.length) {
    const ch = input[index] ?? "";
    if (inString) {
      withoutComments += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      index += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      withoutComments += ch;
      index += 1;
      continue;
    }
    if (ch === "/" && input[index + 1] === "/") {
      index += 2;
      while (index < input.length && input[index] !== "\n") {
        index += 1;
      }
      continue;
    }
    if (ch === "/" && input[index + 1] === "*") {
      index += 2;
      while (index < input.length && !(input[index] === "*" && input[index + 1] === "/")) {
        if (input[index] === "\n") {
          withoutComments += "\n";
        }
        index += 1;
      }
      index += 2;
      continue;
    }
    withoutComments += ch;
    index += 1;
  }

  let output = "";
  inString = false;
  escaped = false;
  for (let cursor = 0; cursor < withoutComments.length; cursor += 1) {
    const ch = withoutComments[cursor] ?? "";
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
      let lookahead = cursor + 1;
      while (lookahead < withoutComments.length && /\s/.test(withoutComments[lookahead] ?? "")) {
        lookahead += 1;
      }
      const next = withoutComments[lookahead];
      if (next === "}" || next === "]") {
        continue;
      }
    }
    output += ch;
  }
  return output;
}
