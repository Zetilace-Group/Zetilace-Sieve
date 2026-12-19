import type fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import { compareText } from "@zetilace/sieve-graph";

import { IntelInputError } from "./errors.js";
import { sortSemverVersions } from "./semver.js";
import type {
  IntelAdvisory,
  IntelPackageMetadata,
  IntelSnapshotData,
  NormalizedAffectedPackage,
  OsvAffectedRange,
  OsvRangeEvent,
  OsvSeverity,
} from "./types.js";

const SNAPSHOT_EXTENSIONS = [".json", ".jsonl"] as const;
const CONTAINER_KEYS = ["advisories", "vulns", "packages", "packageMetadata"] as const;
const RANGE_EVENT_KEYS = ["introduced", "fixed", "last_affected", "limit"] as const;

interface SnapshotFile {
  absolutePath: string;
  relativePath: string;
}

interface MutableAffected {
  ranges: OsvAffectedRange[];
  versions: string[];
  fixedVersions: string[];
  symbols: string[];
  imports: string[];
}

interface SnapshotAccumulator {
  advisories: Map<string, IntelAdvisory>;
  packageMetadata: Map<string, IntelPackageMetadata>;
  skippedAdvisories: number;
  skippedPackageMetadata: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function optionalString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  return value.length > 0 ? value : null;
}

function stringList(value: unknown, label: string, source: string): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new IntelInputError(`Invalid ${label} in ${source}: expected an array of strings.`);
  }
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      throw new IntelInputError(`Invalid ${label} in ${source}: expected string items.`);
    }
    const trimmed = item.trim();
    if (trimmed.length > 0) {
      result.push(trimmed);
    }
  }
  return result;
}

function readRangeEventVersion(
  rawEvent: Record<string, unknown>,
  key: (typeof RANGE_EVENT_KEYS)[number],
  source: string,
): string | undefined {
  const value = rawEvent[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new IntelInputError(
      `Invalid OSV range event "${key}" in ${source}: expected a non-empty string.`,
    );
  }
  return value.trim();
}

function normalizeRanges(rawRanges: unknown, source: string): OsvAffectedRange[] {
  if (rawRanges === undefined) {
    return [];
  }
  if (!Array.isArray(rawRanges)) {
    throw new IntelInputError(`Invalid OSV affected ranges in ${source}: expected an array.`);
  }
  const ranges: OsvAffectedRange[] = [];
  for (const rawRange of rawRanges) {
    if (!isRecord(rawRange)) {
      throw new IntelInputError(`Invalid OSV range in ${source}: expected an object.`);
    }
    const type = nonEmptyString(rawRange["type"]);
    if (type === null) {
      throw new IntelInputError(`Invalid OSV range in ${source}: missing range type.`);
    }
    const rawEvents = rawRange["events"];
    if (!Array.isArray(rawEvents)) {
      throw new IntelInputError(`Invalid OSV range in ${source}: expected an events array.`);
    }
    const events: OsvRangeEvent[] = [];
    for (const rawEvent of rawEvents) {
      if (!isRecord(rawEvent)) {
        throw new IntelInputError(`Invalid OSV range event in ${source}: expected an object.`);
      }
      const introduced = readRangeEventVersion(rawEvent, "introduced", source);
      const fixed = readRangeEventVersion(rawEvent, "fixed", source);
      const lastAffected = readRangeEventVersion(rawEvent, "last_affected", source);
      const limit = readRangeEventVersion(rawEvent, "limit", source);
      if (
        introduced === undefined &&
        fixed === undefined &&
        lastAffected === undefined &&
        limit === undefined
      ) {
        throw new IntelInputError(`Invalid OSV range event in ${source}: no event keys found.`);
      }
      const event: OsvRangeEvent = {};
      if (introduced !== undefined) {
        event.introduced = introduced;
      }
      if (fixed !== undefined) {
        event.fixed = fixed;
      }
      if (lastAffected !== undefined) {
        event.last_affected = lastAffected;
      }
      if (limit !== undefined) {
        event.limit = limit;
      }
      events.push(event);
    }
    ranges.push({ type: type.toUpperCase(), events });
  }
  return ranges;
}

function collectSymbolsAndImports(
  rawAffected: Record<string, unknown>,
  source: string,
): { symbols: string[]; imports: string[] } {
  const symbols: string[] = [];
  const imports: string[] = [];
  const containers: Record<string, unknown>[] = [rawAffected];
  if (isRecord(rawAffected["ecosystem_specific"])) {
    containers.push(rawAffected["ecosystem_specific"]);
  }
  if (isRecord(rawAffected["database_specific"])) {
    containers.push(rawAffected["database_specific"]);
  }

  for (const container of containers) {
    if (container["symbols"] !== undefined) {
      symbols.push(...stringList(container["symbols"], "affected symbols", source));
    }
    if (container["affected_symbols"] !== undefined) {
      symbols.push(...stringList(container["affected_symbols"], "affected symbols", source));
    }
    if (container["imports"] !== undefined) {
      const rawImports = container["imports"];
      if (!Array.isArray(rawImports)) {
        throw new IntelInputError(`Invalid OSV imports in ${source}: expected an array.`);
      }
      for (const item of rawImports) {
        if (typeof item === "string") {
          const trimmed = item.trim();
          if (trimmed.length > 0) {
            imports.push(trimmed);
          }
          continue;
        }
        if (!isRecord(item)) {
          throw new IntelInputError(
            `Invalid OSV imports entry in ${source}: expected a string or object.`,
          );
        }
        const importPath =
          nonEmptyString(item["path"]) ??
          nonEmptyString(item["module"]) ??
          nonEmptyString(item["name"]) ??
          nonEmptyString(item["package"]) ??
          nonEmptyString(item["import"]);
        if (importPath !== null) {
          imports.push(importPath);
        }
        if (item["symbols"] !== undefined) {
          symbols.push(...stringList(item["symbols"], "import symbols", source));
        }
      }
    }
  }

  return {
    symbols: [...new Set(symbols)].sort(compareText),
    imports: [...new Set(imports)].sort(compareText),
  };
}

function dedupeRanges(ranges: readonly OsvAffectedRange[]): OsvAffectedRange[] {
  const byKey = new Map<string, OsvAffectedRange>();
  for (const range of ranges) {
    const key = JSON.stringify(range);
    if (!byKey.has(key)) {
      byKey.set(key, range);
    }
  }
  return [...byKey.entries()]
    .sort(([left], [right]) => compareText(left, right))
    .map(([, range]) => range);
}

function normalizeAffected(
  rawAffectedList: readonly unknown[],
  source: string,
): NormalizedAffectedPackage[] {
  const byPackage = new Map<string, MutableAffected>();

  for (const rawAffected of rawAffectedList) {
    if (!isRecord(rawAffected)) {
      throw new IntelInputError(`Invalid OSV affected entry in ${source}: expected an object.`);
    }
    const rawPackage = rawAffected["package"];
    if (!isRecord(rawPackage)) {
      throw new IntelInputError(`Invalid OSV affected entry in ${source}: missing package.`);
    }
    const ecosystem = nonEmptyString(rawPackage["ecosystem"]);
    if (ecosystem === null) {
      throw new IntelInputError(`Invalid OSV affected entry in ${source}: missing ecosystem.`);
    }
    if (ecosystem.toLowerCase() !== "npm") {
      continue;
    }
    const packageName = nonEmptyString(rawPackage["name"]);
    if (packageName === null) {
      throw new IntelInputError(`Invalid OSV affected entry in ${source}: missing package name.`);
    }

    const ranges = normalizeRanges(rawAffected["ranges"], source);
    const versions = sortSemverVersions(
      stringList(rawAffected["versions"], "affected versions", source),
    );
    const fixedVersions = sortSemverVersions(
      ranges.flatMap((range) =>
        range.events
          .map((event) => event.fixed)
          .filter((fixed): fixed is string => fixed !== undefined),
      ),
    );
    const { symbols, imports } = collectSymbolsAndImports(rawAffected, source);

    const current = byPackage.get(packageName) ?? {
      ranges: [],
      versions: [],
      fixedVersions: [],
      symbols: [],
      imports: [],
    };
    current.ranges.push(...ranges);
    current.versions.push(...versions);
    current.fixedVersions.push(...fixedVersions);
    current.symbols.push(...symbols);
    current.imports.push(...imports);
    byPackage.set(packageName, current);
  }

  return [...byPackage.entries()]
    .sort(([left], [right]) => compareText(left, right))
    .map(([packageName, accumulated]) => {
      const fixedVersions = sortSemverVersions(accumulated.fixedVersions);
      return {
        packageName,
        ecosystem: "npm",
        affectedRanges: dedupeRanges(accumulated.ranges),
        versions: sortSemverVersions(accumulated.versions),
        fixedVersion: fixedVersions[0] ?? null,
        fixedVersions,
        affectedSymbols: [...new Set(accumulated.symbols)].sort(compareText),
        imports: [...new Set(accumulated.imports)].sort(compareText),
      };
    });
}

function normalizeSeverity(rawSeverity: unknown, source: string): OsvSeverity[] {
  if (rawSeverity === undefined) {
    return [];
  }
  if (!Array.isArray(rawSeverity)) {
    throw new IntelInputError(`Invalid OSV severity in ${source}: expected an array.`);
  }
  const byKey = new Map<string, OsvSeverity>();
  for (const item of rawSeverity) {
    if (!isRecord(item)) {
      throw new IntelInputError(`Invalid OSV severity entry in ${source}: expected an object.`);
    }
    const type = nonEmptyString(item["type"]);
    const score = nonEmptyString(item["score"]);
    if (type === null || score === null) {
      throw new IntelInputError(
        `Invalid OSV severity entry in ${source}: expected type and score.`,
      );
    }
    const severity = { type, score };
    byKey.set(`${type}\u0000${score}`, severity);
  }
  return [...byKey.values()].sort(
    (left, right) => compareText(left.type, right.type) || compareText(left.score, right.score),
  );
}

function isAdvisoryLike(raw: Record<string, unknown>): boolean {
  return (
    typeof raw["id"] === "string" &&
    ("affected" in raw || "schema_version" in raw || "modified" in raw)
  );
}

function normalizeAdvisory(raw: Record<string, unknown>, source: string): IntelAdvisory | null {
  const id = nonEmptyString(raw["id"]);
  if (id === null) {
    throw new IntelInputError(`Invalid OSV advisory in ${source}: missing id.`);
  }
  const modifiedAt = nonEmptyString(raw["modified"]);
  if (modifiedAt === null) {
    throw new IntelInputError(`Invalid OSV advisory ${id} in ${source}: missing modified.`);
  }
  const rawAffected = raw["affected"];
  if (!Array.isArray(rawAffected)) {
    throw new IntelInputError(
      `Invalid OSV advisory ${id} in ${source}: expected an affected array.`,
    );
  }
  const affected = normalizeAffected(rawAffected, source);
  if (affected.length === 0) {
    return null;
  }

  const rawDatabaseSpecific = raw["database_specific"];
  const severityLabel = isRecord(rawDatabaseSpecific)
    ? nonEmptyString(rawDatabaseSpecific["severity"])
    : null;

  return {
    id,
    summary: nonEmptyString(raw["summary"]),
    details: optionalString(raw["details"]),
    aliases: [...new Set(stringList(raw["aliases"], "aliases", source))].sort(compareText),
    severity: normalizeSeverity(raw["severity"], source),
    severityLabel,
    publishedAt: nonEmptyString(raw["published"]),
    modifiedAt,
    withdrawnAt: nonEmptyString(raw["withdrawn"]),
    source,
    affected,
  };
}

function isMetadataLike(raw: Record<string, unknown>): boolean {
  const hasName = typeof raw["name"] === "string" || typeof raw["packageName"] === "string";
  const metadataKeys = [
    "license",
    "licenses",
    "deprecated",
    "deprecatedMessage",
    "modifiedAt",
    "version",
  ];
  return hasName && metadataKeys.some((key) => key in raw);
}

function normalizeLicense(value: unknown, source: string): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === "string") {
    return nonEmptyString(value);
  }
  if (Array.isArray(value)) {
    const labels: string[] = [];
    for (const item of value) {
      if (typeof item === "string") {
        const label = nonEmptyString(item);
        if (label !== null) {
          labels.push(label);
        }
        continue;
      }
      if (isRecord(item)) {
        const label = nonEmptyString(item["type"]) ?? nonEmptyString(item["name"]);
        if (label !== null) {
          labels.push(label);
        }
        continue;
      }
      throw new IntelInputError(`Invalid package license in ${source}.`);
    }
    const unique = [...new Set(labels)].sort(compareText);
    return unique.length > 0 ? unique.join(", ") : null;
  }
  if (isRecord(value)) {
    return nonEmptyString(value["type"]) ?? nonEmptyString(value["name"]);
  }
  throw new IntelInputError(`Invalid package license in ${source}.`);
}

function normalizePackageMetadata(
  raw: Record<string, unknown>,
  source: string,
): IntelPackageMetadata | null {
  const packageName = nonEmptyString(raw["packageName"]) ?? nonEmptyString(raw["name"]);
  if (packageName === null) {
    throw new IntelInputError(`Invalid package metadata in ${source}: missing package name.`);
  }
  const rawEcosystem = raw["ecosystem"];
  let ecosystem = "npm";
  if (rawEcosystem !== undefined) {
    if (typeof rawEcosystem !== "string" || rawEcosystem.trim().length === 0) {
      throw new IntelInputError(`Invalid package metadata for ${packageName} in ${source}.`);
    }
    ecosystem = rawEcosystem.trim().toLowerCase();
  }
  if (ecosystem !== "npm") {
    return null;
  }

  const rawVersion = raw["version"];
  if (rawVersion !== undefined && rawVersion !== null && typeof rawVersion !== "string") {
    throw new IntelInputError(`Invalid package version for ${packageName} in ${source}.`);
  }
  const version = typeof rawVersion === "string" ? rawVersion.trim() : "";

  let deprecated = false;
  let deprecatedMessage: string | null = null;
  const rawDeprecated = raw["deprecated"];
  if (typeof rawDeprecated === "string") {
    const trimmed = rawDeprecated.trim();
    if (trimmed.length > 0) {
      deprecated = true;
      deprecatedMessage = trimmed;
    }
  } else if (rawDeprecated === true) {
    deprecated = true;
    deprecatedMessage = nonEmptyString(raw["deprecatedMessage"]);
  } else if (rawDeprecated !== undefined && rawDeprecated !== null && rawDeprecated !== false) {
    throw new IntelInputError(`Invalid deprecated marker for ${packageName} in ${source}.`);
  }
  if (!deprecated && rawDeprecated !== false) {
    deprecatedMessage = null;
  }

  return {
    packageName,
    ecosystem: "npm",
    version,
    license: normalizeLicense(raw["license"] ?? raw["licenses"], source),
    deprecated,
    deprecatedMessage,
    modifiedAt: nonEmptyString(raw["modifiedAt"]) ?? nonEmptyString(raw["modified"]),
    source,
  };
}

function recordMetadata(accumulator: SnapshotAccumulator, metadata: IntelPackageMetadata): void {
  const key = `${metadata.ecosystem}\u0000${metadata.packageName}\u0000${metadata.version}`;
  const existing = accumulator.packageMetadata.get(key);
  if (existing === undefined) {
    accumulator.packageMetadata.set(key, metadata);
    return;
  }
  const existingModified = existing.modifiedAt ?? "";
  const nextModified = metadata.modifiedAt ?? "";
  if (compareText(nextModified, existingModified) > 0) {
    accumulator.packageMetadata.set(key, metadata);
  }
}

function ingestRecord(accumulator: SnapshotAccumulator, raw: unknown, source: string): void {
  if (!isRecord(raw)) {
    throw new IntelInputError(`Invalid snapshot record in ${source}: expected an object.`);
  }
  if (isAdvisoryLike(raw)) {
    const advisory = normalizeAdvisory(raw, source);
    if (advisory === null) {
      accumulator.skippedAdvisories += 1;
      return;
    }
    const existing = accumulator.advisories.get(advisory.id);
    if (existing === undefined || compareText(advisory.modifiedAt, existing.modifiedAt) > 0) {
      accumulator.advisories.set(advisory.id, advisory);
    }
    return;
  }
  if (isMetadataLike(raw)) {
    const metadata = normalizePackageMetadata(raw, source);
    if (metadata === null) {
      accumulator.skippedPackageMetadata += 1;
      return;
    }
    recordMetadata(accumulator, metadata);
    return;
  }
  throw new IntelInputError(
    `Unsupported snapshot record in ${source}: expected an OSV advisory or package metadata record.`,
  );
}

function ingestValue(accumulator: SnapshotAccumulator, value: unknown, source: string): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      ingestRecord(accumulator, item, source);
    }
    return;
  }
  if (!isRecord(value)) {
    throw new IntelInputError(
      `Invalid snapshot document in ${source}: expected JSON object or array.`,
    );
  }
  let handledContainer = false;
  for (const key of CONTAINER_KEYS) {
    const container = value[key];
    if (Array.isArray(container)) {
      handledContainer = true;
      for (const item of container) {
        ingestRecord(accumulator, item, source);
      }
    }
  }
  if (!handledContainer) {
    ingestRecord(accumulator, value, source);
  }
}

function parseJsonDocument(text: string, label: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new IntelInputError(`Invalid OSV snapshot JSON in ${label}: ${errorMessage(error)}`);
  }
}

async function parseSnapshotFile(
  file: SnapshotFile,
  accumulator: SnapshotAccumulator,
): Promise<void> {
  let text: string;
  try {
    text = await fsp.readFile(file.absolutePath, "utf8");
  } catch (error) {
    throw new IntelInputError(
      `Unable to read OSV snapshot file ${file.relativePath}: ${errorMessage(error)}`,
    );
  }
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  if (file.relativePath.toLowerCase().endsWith(".jsonl")) {
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? "";
      if (line.trim().length === 0) {
        continue;
      }
      const label = `${file.relativePath}:${index + 1}`;
      ingestValue(accumulator, parseJsonDocument(line, label), file.relativePath);
    }
    return;
  }
  ingestValue(accumulator, parseJsonDocument(text, file.relativePath), file.relativePath);
}

async function collectSnapshotFiles(directory: string): Promise<SnapshotFile[]> {
  const files: SnapshotFile[] = [];

  async function walk(absoluteDirectory: string, relativeDirectory: string): Promise<void> {
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(absoluteDirectory, { withFileTypes: true });
    } catch (error) {
      throw new IntelInputError(
        `Unable to read OSV snapshot directory ${directory}: ${errorMessage(error)}`,
      );
    }
    entries.sort((left, right) => compareText(left.name, right.name));
    for (const entry of entries) {
      const absolutePath = path.join(absoluteDirectory, entry.name);
      const relativePath =
        relativeDirectory.length === 0 ? entry.name : `${relativeDirectory}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(absolutePath, relativePath);
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      const lowerName = entry.name.toLowerCase();
      if (SNAPSHOT_EXTENSIONS.some((extension) => lowerName.endsWith(extension))) {
        files.push({ absolutePath, relativePath });
      }
    }
  }

  await walk(directory, "");
  return files.sort((left, right) => compareText(left.relativePath, right.relativePath));
}

/** Loads and normalizes OSV advisories and package metadata from an offline snapshot. */
export async function readOsvSnapshot(sourcePath: string): Promise<IntelSnapshotData> {
  const resolvedSource = path.resolve(sourcePath);
  let stats: fs.Stats;
  try {
    stats = await fsp.stat(resolvedSource);
  } catch (error) {
    throw new IntelInputError(`Unable to read OSV snapshot ${sourcePath}: ${errorMessage(error)}`);
  }

  const files: SnapshotFile[] = stats.isDirectory()
    ? await collectSnapshotFiles(resolvedSource)
    : stats.isFile()
      ? [
          {
            absolutePath: resolvedSource,
            relativePath: path.basename(resolvedSource),
          },
        ]
      : [];
  if (files.length === 0) {
    throw new IntelInputError(`No OSV JSON snapshot files found in ${sourcePath}.`);
  }

  const accumulator: SnapshotAccumulator = {
    advisories: new Map<string, IntelAdvisory>(),
    packageMetadata: new Map<string, IntelPackageMetadata>(),
    skippedAdvisories: 0,
    skippedPackageMetadata: 0,
  };
  for (const file of files) {
    await parseSnapshotFile(file, accumulator);
  }

  const advisories = [...accumulator.advisories.values()].sort((left, right) =>
    compareText(left.id, right.id),
  );
  const packageMetadata = [...accumulator.packageMetadata.values()].sort(
    (left, right) =>
      compareText(left.packageName, right.packageName) ||
      compareText(left.ecosystem, right.ecosystem) ||
      compareText(left.version, right.version),
  );
  return {
    filesScanned: files.length,
    advisories,
    packageMetadata,
    skippedAdvisories: accumulator.skippedAdvisories,
    skippedPackageMetadata: accumulator.skippedPackageMetadata,
  };
}
