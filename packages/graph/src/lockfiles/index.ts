import fs from "node:fs";
import path from "node:path";

import { GraphInputError, UnsupportedLockfileError } from "../errors.js";
import type { DiagnosticRecord } from "../schema/core.js";
import { errorMessage } from "../util.js";
import { parseBunLockfile } from "./bun.js";
import { parseNpmLockfile } from "./npm.js";
import { parsePnpmLockfile } from "./pnpm.js";
import type { LockfileParseContext, ParsedLockfile } from "./types.js";
import { parseYarnLockfile } from "./yarn.js";

type LockfileParserKind = "pnpm" | "npm" | "yarn" | "bun";

const LOCKFILE_CANDIDATES: ReadonlyArray<{ file: string; kind: LockfileParserKind }> = [
  { file: "pnpm-lock.yaml", kind: "pnpm" },
  { file: "package-lock.json", kind: "npm" },
  { file: "yarn.lock", kind: "yarn" },
  { file: "bun.lock", kind: "bun" },
];

/**
 * Detects and parses the repository lockfile.
 *
 * Detection order is fixed (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`,
 * `bun.lock`) so repositories containing more than one lockfile behave
 * deterministically. A binary `bun.lockb` without a text `bun.lock` raises
 * `UnsupportedLockfileError`; missing lockfiles return `lockfile: "none"` with a
 * `LOCKFILE_MISSING` diagnostic.
 */
export function loadLockfile(ctx: LockfileParseContext): ParsedLockfile {
  let selected: { file: string; kind: LockfileParserKind; absPath: string } | undefined;
  for (const candidate of LOCKFILE_CANDIDATES) {
    const absPath = path.join(ctx.rootDir, candidate.file);
    if (fs.existsSync(absPath)) {
      selected = { file: candidate.file, kind: candidate.kind, absPath };
      break;
    }
  }

  if (!selected) {
    const binaryLockfile = path.join(ctx.rootDir, "bun.lockb");
    if (fs.existsSync(binaryLockfile)) {
      throw new UnsupportedLockfileError(
        "Binary lockfile `bun.lockb` is not supported. Generate the text lockfile `bun.lock` (for example, run `bun install --lockfile-only`) or run with the `bun` adapter.",
      );
    }
    const diagnostics: DiagnosticRecord[] = [
      {
        code: "LOCKFILE_MISSING",
        severity: "warning",
        message:
          "No supported lockfile found (expected pnpm-lock.yaml, package-lock.json, yarn.lock, or bun.lock). Only workspace manifests and internal workspace links are resolved.",
      },
    ];
    return {
      kind: "none",
      nodes: [],
      edges: [],
      resolveWorkspaceDependency: () => undefined,
      diagnostics,
    };
  }

  let text: string;
  try {
    text = fs.readFileSync(selected.absPath, "utf8");
  } catch (error) {
    throw new GraphInputError(
      "INVALID_LOCKFILE",
      `Unable to read ${selected.file}: ${errorMessage(error)}`,
    );
  }

  switch (selected.kind) {
    case "pnpm":
      return parsePnpmLockfile(text, ctx);
    case "npm":
      return parseNpmLockfile(text, ctx);
    case "yarn":
      return parseYarnLockfile(text, ctx);
    case "bun":
      return parseBunLockfile(text, ctx);
  }
}
