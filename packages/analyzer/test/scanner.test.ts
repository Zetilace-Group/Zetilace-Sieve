import {
  collectSourceFiles,
  DEFAULT_IGNORED_DIRECTORIES,
  MAX_SOURCE_FILE_BYTES,
  SOURCE_FILE_EXTENSIONS,
} from "@zetilace/sieve-analyzer";
import { describe, expect, it } from "vitest";

import { withTempRepo } from "./helpers.js";

describe("collectSourceFiles", () => {
  it("skips built-in directories and honors root plus nested .gitignore files", async () => {
    await withTempRepo(async ({ dir, write }) => {
      await write(
        ".gitignore",
        [
          "# comments are ignored",
          "ignored-dir/",
          "*.generated.ts",
          "!keep.generated.ts",
          "/root-only.js",
          "",
        ].join("\n"),
      );
      await write("nested/.gitignore", "skip.js\n");
      await write("src/b.ts", "export const b = 1;\n");
      await write("src/a.jsx", "export const a = <div />;\n");
      await write("src/types.d.ts", "export type T = string;\n");
      await write("src/keep.generated.ts", "export const keep = true;\n");
      await write("src/drop.generated.ts", "export const drop = true;\n");
      await write("src/root-only.js", "export const nested = true;\n");
      await write("root-only.js", "export const root = true;\n");
      await write("ignored-dir/secret.ts", "export const secret = true;\n");
      await write("nested/keep.ts", "export const keepNested = true;\n");
      await write("nested/skip.js", "export const skip = true;\n");
      await write("src/data.json", "{}\n");
      await write("src/styles.css", "body {}\n");

      for (const ignored of DEFAULT_IGNORED_DIRECTORIES) {
        await write(`${ignored}/ignored.ts`, "export const ignored = true;\n");
      }
      expect(DEFAULT_IGNORED_DIRECTORIES).toEqual([
        "node_modules",
        ".git",
        "dist",
        "build",
        ".next",
        ".expo",
        "coverage",
      ]);

      const result = await collectSourceFiles(dir);
      expect(result.diagnostics).toEqual([]);
      expect(result.files.map((file) => file.relativePath)).toEqual([
        "nested/keep.ts",
        "src/a.jsx",
        "src/b.ts",
        "src/keep.generated.ts",
        "src/root-only.js",
        "src/types.d.ts",
      ]);
      for (const file of result.files) {
        expect(file.size).toBeGreaterThan(0);
        expect(file.relativePath.includes("\\")).toBe(false);
        expect(file.relativePath.startsWith("./")).toBe(false);
      }
      expect(SOURCE_FILE_EXTENSIONS).toContain(".ts");
      expect(SOURCE_FILE_EXTENSIONS).toContain(".cts");
    });
  });

  it("supports disabling .gitignore filtering and adding extra ignored directories", async () => {
    await withTempRepo(async ({ dir, write }) => {
      await write(".gitignore", "ignored-dir/\n");
      await write("ignored-dir/kept.ts", "export const kept = true;\n");
      await write("src/app.ts", "export const app = true;\n");
      await write("generated/schema.ts", "export const schema = true;\n");
      await write("node_modules/dep/index.js", "module.exports = {};\n");

      const withoutGitignore = await collectSourceFiles(dir, { followGitignore: false });
      expect(withoutGitignore.diagnostics).toEqual([]);
      expect(withoutGitignore.files.map((file) => file.relativePath)).toEqual([
        "generated/schema.ts",
        "ignored-dir/kept.ts",
        "src/app.ts",
      ]);

      const withExtraIgnore = await collectSourceFiles(dir, {
        followGitignore: false,
        extraIgnoredDirectories: ["generated"],
      });
      expect(withExtraIgnore.files.map((file) => file.relativePath)).toEqual([
        "ignored-dir/kept.ts",
        "src/app.ts",
      ]);

      const withGitignore = await collectSourceFiles(dir, {
        extraIgnoredDirectories: ["generated"],
      });
      expect(withGitignore.files.map((file) => file.relativePath)).toEqual(["src/app.ts"]);
    });
  });

  it("omits oversized files and reports FILE_TOO_LARGE using the 2 MB default guard", async () => {
    expect(MAX_SOURCE_FILE_BYTES).toBe(2 * 1024 * 1024);
    await withTempRepo(async ({ dir, write }) => {
      await write("src/small.ts", "export const small = true;\n");
      await write("src/huge.ts", new Uint8Array(MAX_SOURCE_FILE_BYTES + 1).fill(32));

      const result = await collectSourceFiles(dir);
      expect(result.files.map((file) => file.relativePath)).toEqual(["src/small.ts"]);
      expect(result.diagnostics).toHaveLength(1);
      expect(result.diagnostics[0]).toMatchObject({
        code: "FILE_TOO_LARGE",
        severity: "warning",
        file: "src/huge.ts",
      });
      expect(result.diagnostics[0]?.message).toContain("2097152");

      const customLimit = await collectSourceFiles(dir, { maxFileSizeBytes: 8 });
      expect(customLimit.files).toEqual([]);
      expect(customLimit.diagnostics.map((diagnostic) => diagnostic.file)).toEqual([
        "src/huge.ts",
        "src/small.ts",
      ]);
    });
  });

  it("throws a clear error when the scan root is missing or not a directory", async () => {
    await withTempRepo(async ({ dir, write }) => {
      const file = await write("not-a-dir.txt", "x");
      await expect(collectSourceFiles(dir, { followGitignore: false })).resolves.toMatchObject({
        files: [],
      });
      await expect(collectSourceFiles(`${dir}/missing-root`)).rejects.toThrow(
        /Unable to read scan root/,
      );
      await expect(collectSourceFiles(file)).rejects.toThrow(/not a directory/);
    });
  });
});
