import { describe, expect, it } from "vitest";

import {
  isValidSemverVersion,
  isVersionAffected,
  matchesAffectedRange,
  matchesExplicitVersion,
  sortSemverVersions,
} from "../src/semver.js";
import type { OsvAffectedRange } from "../src/types.js";

describe("intel semver matching", () => {
  it("sorts parseable semver versions and keeps a deterministic fallback", () => {
    expect(sortSemverVersions(["4.4.3", "2.6.10", "2.6.9", "2.0.0-alpha.1"])).toEqual([
      "2.0.0-alpha.1",
      "2.6.9",
      "2.6.10",
      "4.4.3",
    ]);
    expect(sortSemverVersions(["not-semver", "1.0.0", "1.0.0"])).toEqual(["1.0.0", "not-semver"]);
    expect(isValidSemverVersion("4.4.3")).toBe(true);
    expect(isValidSemverVersion("workspace:*")).toBe(false);
  });

  it("evaluates introduced/fixed intervals as half-open ranges", () => {
    const range: OsvAffectedRange = {
      type: "SEMVER",
      events: [{ introduced: "1.2.0" }, { fixed: "1.4.0" }],
    };
    expect(matchesAffectedRange("1.1.9", range)).toBe(false);
    expect(matchesAffectedRange("1.2.0", range)).toBe(true);
    expect(matchesAffectedRange("1.3.9", range)).toBe(true);
    expect(matchesAffectedRange("1.4.0", range)).toBe(false);
  });

  it("handles multiple intervals within one range and unbounded introduced 0", () => {
    const range: OsvAffectedRange = {
      type: "SEMVER",
      events: [
        { introduced: "1.0.0" },
        { fixed: "1.1.0" },
        { introduced: "2.0.0" },
        { fixed: "2.1.0" },
      ],
    };
    expect(matchesAffectedRange("1.0.5", range)).toBe(true);
    expect(matchesAffectedRange("1.1.0", range)).toBe(false);
    expect(matchesAffectedRange("1.5.0", range)).toBe(false);
    expect(matchesAffectedRange("2.0.5", range)).toBe(true);
    expect(matchesAffectedRange("2.1.0", range)).toBe(false);

    const unbounded: OsvAffectedRange = {
      type: "SEMVER",
      events: [{ introduced: "0" }],
    };
    expect(matchesAffectedRange("0.0.1", unbounded)).toBe(true);
    expect(matchesAffectedRange("99.0.0", unbounded)).toBe(true);
  });

  it("treats last_affected as inclusive and limit as exclusive", () => {
    const lastAffected: OsvAffectedRange = {
      type: "SEMVER",
      events: [{ introduced: "1.0.0" }, { last_affected: "1.2.0" }],
    };
    expect(matchesAffectedRange("0.9.9", lastAffected)).toBe(false);
    expect(matchesAffectedRange("1.2.0", lastAffected)).toBe(true);
    expect(matchesAffectedRange("1.2.1", lastAffected)).toBe(false);

    const limited: OsvAffectedRange = {
      type: "SEMVER",
      events: [{ introduced: "1.0.0" }, { limit: "2.0.0" }],
    };
    expect(matchesAffectedRange("1.9.9", limited)).toBe(true);
    expect(matchesAffectedRange("2.0.0", limited)).toBe(false);
  });

  it("handles prerelease precedence and non-semver ranges honestly", () => {
    const range: OsvAffectedRange = {
      type: "SEMVER",
      events: [{ introduced: "1.0.0" }, { fixed: "1.0.1" }],
    };
    expect(matchesAffectedRange("1.0.1-beta.1", range)).toBe(true);
    expect(matchesAffectedRange("1.0.1", range)).toBe(false);
    expect(matchesAffectedRange("1.0.0-alpha.1", range)).toBe(false);
    expect(matchesAffectedRange("not-a-version", range)).toBe(false);

    const gitRange: OsvAffectedRange = {
      type: "GIT",
      events: [{ introduced: "0" }, { fixed: "deadbeef" }],
    };
    expect(matchesAffectedRange("1.0.0", gitRange)).toBe(false);
    expect(
      isVersionAffected("1.0.0", [gitRange], ["1.0.0"]),
      "explicit versions still match when ranges are not semver",
    ).toBe(true);
  });

  it("matches explicit version lists with semver equality", () => {
    expect(matchesExplicitVersion("2.0.0", ["2.0.0"])).toBe(true);
    expect(matchesExplicitVersion("2.0.0+build.1", ["2.0.0"])).toBe(true);
    expect(matchesExplicitVersion("2.0.1", ["2.0.0"])).toBe(false);
    expect(isVersionAffected("2.0.1", [], ["2.0.0"])).toBe(false);
  });
});
