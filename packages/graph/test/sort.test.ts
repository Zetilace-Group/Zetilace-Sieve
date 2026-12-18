import {
  canonicalizeCycle,
  compareStringArrays,
  compareText,
  compareVersions,
  sortCycles,
  sortDiagnostics,
  sortDuplicates,
} from "@zetilace/sieve-graph/schema";
import { describe, expect, it } from "vitest";

describe("canonical sort helpers", () => {
  it("compares text using deterministic UTF-16 code unit order", () => {
    expect(compareText("alpha", "beta")).toBe(-1);
    expect(compareText("beta", "alpha")).toBe(1);
    expect(compareText("same", "same")).toBe(0);
    expect(compareText("Z", "a")).toBeLessThan(0);
  });

  it("compares versions naturally", () => {
    expect(compareVersions("2.0.0", "2.1.3")).toBeLessThan(0);
    expect(compareVersions("2.1.3", "2.0.0")).toBeGreaterThan(0);
    expect(compareVersions("2.10.0", "2.2.0")).toBeGreaterThan(0);
    expect(compareVersions("10.0.0", "2.0.0")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.0", "1.0.0-beta.1")).toBeLessThan(0);
  });

  it("compares string arrays lexicographically", () => {
    expect(compareStringArrays(["a", "b"], ["a", "b"])).toBe(0);
    expect(compareStringArrays(["a", "b"], ["a", "c"])).toBe(-1);
    expect(compareStringArrays(["a"], ["a", "b"])).toBeLessThan(0);
    expect(compareStringArrays([], ["a"])).toBeLessThan(0);
  });

  it("rotates cycles so the smallest node id comes first", () => {
    expect(canonicalizeCycle(["c", "a", "b"])).toEqual(["a", "b", "c"]);
    expect(canonicalizeCycle(["b", "a"])).toEqual(["a", "b"]);
    expect(canonicalizeCycle(["only"])).toEqual(["only"]);
    expect(canonicalizeCycle([])).toEqual([]);
  });

  it("deduplicates cycles by rotation and sorts them", () => {
    const sorted = sortCycles([
      ["b", "c", "a"],
      ["a", "b", "c"],
      ["a", "c"],
      ["c", "a"],
    ]);
    expect(sorted).toEqual([
      ["a", "b", "c"],
      ["a", "c"],
    ]);
  });

  it("sorts duplicate package versions naturally", () => {
    expect(
      sortDuplicates([
        { name: "zeta", versions: ["1.0.0", "1.0.0"] },
        { name: "alpha", versions: ["2.10.0", "2.2.0", "2.2.0"] },
      ]),
    ).toEqual([
      { name: "alpha", versions: ["2.2.0", "2.10.0"] },
      { name: "zeta", versions: ["1.0.0"] },
    ]);
  });

  it("sorts diagnostics by code, file, line, package, column, severity, message", () => {
    const sorted = sortDiagnostics([
      {
        code: "LOCKFILE_PARTIAL",
        severity: "warning",
        message: "b",
        file: "pnpm-lock.yaml",
      },
      {
        code: "DYNAMIC_IMPORT",
        severity: "warning",
        message: "later line",
        file: "src/b.ts",
        line: 10,
      },
      {
        code: "DYNAMIC_IMPORT",
        severity: "warning",
        message: "earlier line",
        file: "src/a.ts",
        line: 3,
      },
      {
        code: "DYNAMIC_IMPORT",
        severity: "warning",
        message: "same file",
        file: "src/a.ts",
        line: 1,
      },
    ]);
    expect(sorted.map((entry) => `${entry.code}:${entry.file ?? ""}:${entry.line ?? 0}`)).toEqual([
      "DYNAMIC_IMPORT:src/a.ts:1",
      "DYNAMIC_IMPORT:src/a.ts:3",
      "DYNAMIC_IMPORT:src/b.ts:10",
      "LOCKFILE_PARTIAL:pnpm-lock.yaml:0",
    ]);
  });
});
