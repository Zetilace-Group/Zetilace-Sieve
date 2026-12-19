import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PackageUsageRecord } from "@zetilace/sieve-graph";
import { compareText } from "@zetilace/sieve-graph";
import { expect } from "vitest";

export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

export const FIXTURE_NAMES = [
  "node-basic",
  "react-vite",
  "nextjs-app",
  "expo-rn",
  "pnpm-monorepo",
] as const;

export type FixtureName = (typeof FIXTURE_NAMES)[number];

export function fixtureDir(name: FixtureName): string {
  return path.join(REPO_ROOT, "fixtures", name);
}

export interface TempRepo {
  readonly dir: string;
  write(relativePath: string, content: string | Uint8Array): Promise<string>;
}

/**
 * Creates a temporary repository inside the workspace (not `/tmp`) so the
 * oxc-resolver WASI fallback can preopen it, and always removes it afterward.
 */
export async function withTempRepo(
  run: (repo: TempRepo) => Promise<void>,
  prefix = ".sieve-analyzer-test-",
): Promise<void> {
  const dir = await fsp.mkdtemp(path.join(REPO_ROOT, prefix));
  const write = async (relativePath: string, content: string | Uint8Array): Promise<string> => {
    const absolutePath = path.join(dir, ...relativePath.split("/"));
    await fsp.mkdir(path.dirname(absolutePath), { recursive: true });
    await fsp.writeFile(absolutePath, content);
    return absolutePath;
  };
  try {
    await run({ dir, write });
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

export function requireRecord(
  usage: readonly PackageUsageRecord[],
  workspace: string,
  packageName: string,
): PackageUsageRecord {
  const record = usage.find(
    (candidate) => candidate.workspace === workspace && candidate.packageName === packageName,
  );
  if (record === undefined) {
    throw new Error(`Missing usage record for ${workspace} / ${packageName}`);
  }
  return record;
}

export function expectCanonicalUsage(usage: readonly PackageUsageRecord[]): void {
  const keys = usage.map((record) => `${record.workspace}\u0000${record.packageName}`);
  expect(keys).toEqual([...keys].sort(compareText));

  for (const record of usage) {
    const evidenceKeys = record.evidence.map(
      (evidence) =>
        `${evidence.file}\u0000${String(evidence.line).padStart(10, "0")}\u0000${String(
          evidence.column,
        ).padStart(10, "0")}\u0000${evidence.specifier}`,
    );
    expect(evidenceKeys).toEqual([...evidenceKeys].sort(compareText));
    const pathKeys = record.shortestPaths.map((nodes) => nodes.join("\u0000"));
    expect(pathKeys).toEqual([...pathKeys].sort(compareText));
  }
}
