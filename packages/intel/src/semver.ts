import { compareText } from "@zetilace/sieve-graph";
import semver from "semver";

import type { OsvAffectedRange, OsvRangeEvent } from "./types.js";

interface OpenInterval {
  introduced?: string;
  fixed?: string;
  lastAffected?: string;
  limit?: string;
}

function normalizeVersion(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return semver.valid(trimmed);
}

function compareVersions(a: string, b: string): number | null {
  const left = normalizeVersion(a);
  const right = normalizeVersion(b);
  if (left === null || right === null) {
    return null;
  }
  return semver.compare(left, right);
}

/** Sorts parseable semver strings ascending, with deterministic lexical fallback. */
export function sortSemverVersions(values: readonly string[]): string[] {
  const unique = [...new Set(values)];
  return unique.sort((left, right) => {
    const compared = compareVersions(left, right);
    if (compared !== null && compared !== 0) {
      return compared;
    }
    return compareText(left, right);
  });
}

export function isValidSemverVersion(value: string): boolean {
  return normalizeVersion(value) !== null;
}

export function matchesExplicitVersion(version: string, versions: readonly string[]): boolean {
  const normalized = normalizeVersion(version);
  for (const candidate of versions) {
    if (candidate.trim() === version.trim()) {
      return true;
    }
    if (normalized !== null) {
      const candidateNormalized = normalizeVersion(candidate);
      if (candidateNormalized !== null && semver.eq(normalized, candidateNormalized)) {
        return true;
      }
    }
  }
  return false;
}

function buildIntervals(events: readonly OsvRangeEvent[]): OpenInterval[] {
  const intervals: OpenInterval[] = [];
  let current: { introduced?: string } | null = null;

  for (const event of events) {
    if (event.introduced !== undefined) {
      current = { introduced: event.introduced };
      continue;
    }
    if (current === null) {
      continue;
    }
    if (event.fixed !== undefined) {
      intervals.push({ ...current, fixed: event.fixed });
      current = null;
      continue;
    }
    if (event.last_affected !== undefined) {
      intervals.push({ ...current, lastAffected: event.last_affected });
      current = null;
      continue;
    }
    if (event.limit !== undefined) {
      intervals.push({ ...current, limit: event.limit });
      current = null;
    }
  }

  if (current !== null) {
    intervals.push({ ...current });
  }

  return intervals;
}

function intervalIncludes(version: string, interval: OpenInterval): boolean {
  if (interval.introduced !== undefined && interval.introduced !== "0") {
    const compared = compareVersions(version, interval.introduced);
    if (compared === null || compared < 0) {
      return false;
    }
  }
  if (interval.fixed !== undefined) {
    const compared = compareVersions(version, interval.fixed);
    if (compared === null || compared >= 0) {
      return false;
    }
  }
  if (interval.lastAffected !== undefined) {
    const compared = compareVersions(version, interval.lastAffected);
    if (compared === null || compared > 0) {
      return false;
    }
  }
  if (interval.limit !== undefined) {
    const compared = compareVersions(version, interval.limit);
    if (compared === null || compared >= 0) {
      return false;
    }
  }
  return true;
}

/**
 * Evaluates OSV SEMVER events: `introduced` and `last_affected` are inclusive,
 * while `fixed` and `limit` are exclusive upper bounds.
 */
export function matchesAffectedRange(version: string, range: OsvAffectedRange): boolean {
  if (range.type.toUpperCase() !== "SEMVER") {
    return false;
  }
  if (normalizeVersion(version) === null) {
    return false;
  }
  return buildIntervals(range.events).some((interval) => intervalIncludes(version, interval));
}

export function isVersionAffected(
  version: string,
  affectedRanges: readonly OsvAffectedRange[],
  versions: readonly string[],
): boolean {
  if (matchesExplicitVersion(version, versions)) {
    return true;
  }
  return affectedRanges.some((range) => matchesAffectedRange(version, range));
}
