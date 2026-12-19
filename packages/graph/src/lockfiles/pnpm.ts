import { parseAllDocuments } from "yaml";

import { GraphInputError } from "../errors.js";
import type { DependencySection, DiagnosticRecord } from "../schema/core.js";
import { compareText } from "../schema/sort.js";
import { errorMessage, isRecord, readField } from "../util.js";
import {
  DEPENDENCY_SECTIONS,
  normalizeWorkspacePath,
  parsePackageKey,
  pickVersionForRange,
  resolveRelativeWorkspacePath,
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

interface ImporterDependency {
  specifier: string | undefined;
  version: string;
}

function importerKey(
  workspacePath: string,
  section: DependencySection,
  packageName: string,
): string {
  return `${workspacePath}\u0000${section}\u0000${packageName}`;
}

function normalizeMapKey(key: string): string {
  return key.startsWith("/") ? key.slice(1) : key;
}

function versionString(value: unknown): string | undefined {
  if (typeof value === "string" && value.length > 0) {
    return value;
  }
  if (isRecord(value)) {
    const version = readField(value, "version");
    if (typeof version === "string" && version.length > 0) {
      return version;
    }
  }
  return undefined;
}

const MERGED_MAP_FIELDS = ["importers", "packages", "snapshots"] as const;

/**
 * Reads every YAML document in a pnpm lockfile. pnpm may write auxiliary
 * documents (for example package-manager dependency locks) before the main
 * workspace lockfile, so fields are merged deterministically: scalar fields use
 * the last document that defines them, while importer/package/snapshot maps are
 * combined with later documents taking precedence on duplicate keys.
 */
function parsePnpmDocuments(text: string): Record<string, unknown> {
  let documents: unknown[];
  try {
    documents = parseAllDocuments(text).map((document) => document.toJS());
  } catch (error) {
    throw new GraphInputError("INVALID_LOCKFILE", `Invalid pnpm-lock.yaml: ${errorMessage(error)}`);
  }
  const records = documents.filter((document): document is Record<string, unknown> =>
    isRecord(document),
  );
  if (records.length === 0) {
    throw new GraphInputError(
      "INVALID_LOCKFILE",
      "Invalid pnpm-lock.yaml: expected a YAML mapping.",
    );
  }

  const merged: Record<string, unknown> = {};
  for (const record of records) {
    for (const [key, value] of Object.entries(record)) {
      if (!MERGED_MAP_FIELDS.includes(key as (typeof MERGED_MAP_FIELDS)[number])) {
        merged[key] = value;
      }
    }
  }

  for (const field of MERGED_MAP_FIELDS) {
    const combined = new Map<string, unknown>();
    for (const record of records) {
      const value = readField(record, field);
      if (!isRecord(value)) {
        continue;
      }
      for (const key of Object.keys(value)) {
        combined.set(key, value[key]);
      }
    }
    if (combined.size > 0) {
      merged[field] = Object.fromEntries(
        [...combined.entries()].sort(([a], [b]) => compareText(a, b)),
      );
    }
  }

  return merged;
}

export function parsePnpmLockfile(text: string, ctx: LockfileParseContext): ParsedLockfile {
  const raw = parsePnpmDocuments(text);
  const diagnostics: DiagnosticRecord[] = [];
  const rawVersion = readField(raw, "lockfileVersion");
  const major = Number(String(rawVersion ?? "").split(".")[0]);
  if (Number.isFinite(major) && major > 0 && major < 6) {
    diagnostics.push({
      code: "LOCKFILE_PARTIAL",
      severity: "warning",
      message: `pnpm-lock.yaml v${String(rawVersion)} is parsed in partial mode; lockfileVersion 6 or 9 is fully supported.`,
      file: "pnpm-lock.yaml",
    });
  }

  const packageEntries = new Map<string, Record<string, unknown>>();
  const rawPackages = readField(raw, "packages");
  if (isRecord(rawPackages)) {
    for (const key of Object.keys(rawPackages).sort(compareText)) {
      const entry = rawPackages[key];
      if (isRecord(entry)) {
        packageEntries.set(normalizeMapKey(key), entry);
      }
    }
  }

  const snapshotEntries = new Map<string, Record<string, unknown>>();
  const rawSnapshots = readField(raw, "snapshots");
  if (isRecord(rawSnapshots)) {
    for (const key of Object.keys(rawSnapshots).sort(compareText)) {
      const entry = rawSnapshots[key];
      if (isRecord(entry)) {
        snapshotEntries.set(normalizeMapKey(key), entry);
      }
    }
  }

  const nodes = new Map<string, LockNode>();

  const ensureNode = (name: string, version: string, optionalHint: boolean): string => {
    const id = `${name}@${version}`;
    const existing = nodes.get(id);
    if (existing) {
      if (optionalHint) {
        existing.isOptionalHint = true;
      }
    } else {
      nodes.set(id, { id, name, version, isOptionalHint: optionalHint });
    }
    return id;
  };

  const registerKey = (key: string, entry: Record<string, unknown>): void => {
    const parsed = parsePackageKey(key);
    if (!parsed) {
      return;
    }
    const optional = readField(entry, "optional") === true;
    ensureNode(parsed.name, parsed.version, optional);
  };

  for (const [key, entry] of packageEntries) {
    registerKey(key, entry);
  }
  for (const [key, entry] of snapshotEntries) {
    registerKey(key, entry);
  }

  const edges: LockEdge[] = [];
  const dependencySource = snapshotEntries.size > 0 ? snapshotEntries : packageEntries;
  const edgeSections: ReadonlyArray<readonly [string, DependencySection]> = [
    ["dependencies", "transitive"],
    ["optionalDependencies", "optionalDependencies"],
  ];

  for (const [key, entry] of dependencySource) {
    const parsedKey = parsePackageKey(key);
    if (!parsedKey) {
      continue;
    }
    const fromId = `${parsedKey.name}@${parsedKey.version}`;
    for (const [field, kind] of edgeSections) {
      const deps = entry[field];
      if (!isRecord(deps)) {
        continue;
      }
      for (const depName of Object.keys(deps).sort(compareText)) {
        const depVersion = versionString(deps[depName]);
        if (depVersion === undefined) {
          continue;
        }
        if (
          depVersion.startsWith("link:") ||
          depVersion.startsWith("workspace:") ||
          depVersion.startsWith("file:")
        ) {
          continue;
        }
        const base = stripPeerSuffix(depVersion.startsWith("/") ? depVersion.slice(1) : depVersion);
        if (base.length === 0) {
          continue;
        }
        const targetId = ensureNode(depName, base, false);
        edges.push({ from: fromId, to: targetId, kind, range: depVersion });
      }
    }
  }

  const importerIndex = new Map<string, ImporterDependency>();
  const addImporter = (importerPath: string, importer: Record<string, unknown>): void => {
    const normalizedPath = normalizeWorkspacePath(importerPath);
    for (const section of DEPENDENCY_SECTIONS) {
      const sectionValue = importer[section];
      if (!isRecord(sectionValue)) {
        continue;
      }
      for (const packageName of Object.keys(sectionValue).sort(compareText)) {
        const rawEntry = sectionValue[packageName];
        let version: string | undefined;
        let specifier: string | undefined;
        if (typeof rawEntry === "string") {
          version = rawEntry;
          specifier = rawEntry;
        } else if (isRecord(rawEntry)) {
          const rawSpecifier = readField(rawEntry, "specifier");
          specifier = typeof rawSpecifier === "string" ? rawSpecifier : undefined;
          const rawVersion = readField(rawEntry, "version");
          version =
            typeof rawVersion === "string"
              ? rawVersion
              : rawVersion === undefined
                ? undefined
                : String(rawVersion);
        }
        if (version === undefined || version.length === 0) {
          continue;
        }
        importerIndex.set(importerKey(normalizedPath, section, packageName), {
          specifier,
          version,
        });
      }
    }
  };

  const rawImporters = readField(raw, "importers");
  if (isRecord(rawImporters)) {
    for (const importerPath of Object.keys(rawImporters).sort(compareText)) {
      const importer = rawImporters[importerPath];
      if (isRecord(importer)) {
        addImporter(importerPath, importer);
      }
    }
  } else {
    // pnpm v5-style lockfile: top-level dependency sections describe the root importer.
    addImporter(".", raw);
  }

  const resolveWorkspaceDependency = (query: WorkspaceDependencyQuery): string | undefined => {
    const workspacePath = normalizeWorkspacePath(query.workspacePath);
    let entry = importerIndex.get(importerKey(workspacePath, query.section, query.packageName));
    if (!entry) {
      for (const section of DEPENDENCY_SECTIONS) {
        const candidate = importerIndex.get(importerKey(workspacePath, section, query.packageName));
        if (candidate) {
          entry = candidate;
          break;
        }
      }
    }

    if (entry) {
      const versionRef = entry.version;
      if (versionRef.startsWith("link:")) {
        const targetPath = resolveRelativeWorkspacePath(
          workspacePath,
          versionRef.slice("link:".length),
        );
        const target = ctx.workspacesByPath.get(targetPath);
        if (target) {
          return internalWorkspaceNodeId(target);
        }
      }
      if (
        versionRef.startsWith("link:") ||
        versionRef.startsWith("workspace:") ||
        versionRef.startsWith("file:")
      ) {
        const target = ctx.workspacesByName.get(query.packageName);
        return target ? internalWorkspaceNodeId(target) : undefined;
      }
      if (versionRef.startsWith("/")) {
        const aliased = parsePackageKey(versionRef);
        if (aliased) {
          return ensureNode(aliased.name, aliased.version, false);
        }
      }
      const base = stripPeerSuffix(versionRef);
      if (base.length === 0) {
        return undefined;
      }
      return ensureNode(query.packageName, base, false);
    }

    if (
      query.range.startsWith("workspace:") ||
      query.range.startsWith("link:") ||
      query.range.startsWith("file:")
    ) {
      const target = ctx.workspacesByName.get(query.packageName);
      return target ? internalWorkspaceNodeId(target) : undefined;
    }

    const versions = [...nodes.values()]
      .filter((node) => node.name === query.packageName)
      .map((node) => node.version);
    const picked = pickVersionForRange(versions, query.range);
    return picked !== undefined ? `${query.packageName}@${picked}` : undefined;
  };

  return {
    kind: "pnpm",
    get nodes(): LockNode[] {
      return [...nodes.values()];
    },
    edges,
    resolveWorkspaceDependency,
    diagnostics,
  };
}
