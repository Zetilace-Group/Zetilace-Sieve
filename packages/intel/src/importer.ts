import { readOsvSnapshot } from "./osv.js";
import { writeIntelSnapshot } from "./store.js";
import type { IntelImportResult } from "./types.js";

/**
 * Imports an offline OSV JSON snapshot (file, JSONL file, or directory tree)
 * into the local SQLite cache. No network access is performed.
 */
export async function importOsvSnapshot(
  sourcePath: string,
  cacheDbPath: string,
): Promise<IntelImportResult> {
  const snapshot = await readOsvSnapshot(sourcePath);
  return writeIntelSnapshot(cacheDbPath, snapshot);
}
