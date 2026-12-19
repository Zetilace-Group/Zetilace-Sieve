import fs from "node:fs";
import path from "node:path";

import { collectSourceFiles } from "@zetilace/sieve-analyzer";
import { type ChangeImpactRecord, compareText } from "@zetilace/sieve-graph";

import { diffApiSurfaces } from "./diff.js";
import { type LoadedPackageSurface, loadPackageSurfaceInternal } from "./loader.js";
import { mapAffectedUsages, type UsageLocation } from "./mapper.js";
import { loadTypeScript } from "./program.js";
import { type AnalyzeImpactOptions, type ImpactAnalysisResult, ImpactInputError } from "./types.js";

function compareUsages(left: UsageLocation, right: UsageLocation): number {
  return compareText(left.file, right.file) || left.line - right.line || left.column - right.column;
}

/**
 * Compares two local package API surfaces and maps breaking symbols to actual
 * call sites in the repository. Runs fully offline and never mutates inputs.
 */
export async function analyzeImpact(options: AnalyzeImpactOptions): Promise<ImpactAnalysisResult> {
  const repoAbs = path.resolve(options.repoDir);
  let repoStat: fs.Stats;
  try {
    repoStat = fs.statSync(repoAbs);
  } catch {
    throw new ImpactInputError(`Repository directory not found: ${options.repoDir}`);
  }
  if (!repoStat.isDirectory()) {
    throw new ImpactInputError(`Repository path is not a directory: ${options.repoDir}`);
  }

  const searchDirs = [...(options.searchDirs ?? [])].map((directory) => path.resolve(directory));
  const loadOptions = { packageName: options.packageName, repoDir: repoAbs, searchDirs };

  const from = await loadPackageSurfaceInternal(options.from, loadOptions);
  let to: LoadedPackageSurface | undefined;
  try {
    to = await loadPackageSurfaceInternal(options.to, loadOptions);
    const changes = diffApiSurfaces(from.surface, to.surface);

    const scan = await collectSourceFiles(repoAbs);
    const compiler = await loadTypeScript();
    const mapped = mapAffectedUsages({
      compiler,
      repoAbs,
      packageName: options.packageName,
      from,
      sourceFiles: scan.files.map((file) => file.absolutePath),
    });

    const records: ChangeImpactRecord[] = changes
      .map((change) => {
        const usages = [...(mapped.usagesBySymbol.get(change.symbol) ?? [])].sort(compareUsages);
        return {
          packageName: options.packageName,
          fromVersion: from.surface.version,
          toVersion: to?.surface.version ?? "unknown",
          symbol: change.symbol,
          changeKind: change.changeKind,
          affectedUsages: usages.map((usage) => ({
            file: usage.file,
            line: usage.line,
            column: usage.column,
          })),
        };
      })
      .sort(
        (left, right) =>
          compareText(left.packageName, right.packageName) ||
          compareText(left.symbol, right.symbol) ||
          compareText(left.changeKind, right.changeKind),
      );

    let impactedCallSiteCount = 0;
    const impactedFiles = new Set<string>();
    for (const record of records) {
      impactedCallSiteCount += record.affectedUsages.length;
      for (const usage of record.affectedUsages) {
        impactedFiles.add(usage.file);
      }
    }

    return {
      packageName: options.packageName,
      fromVersion: from.surface.version,
      toVersion: to.surface.version,
      fromSymbolCount: Object.keys(from.surface.symbols).length,
      toSymbolCount: Object.keys(to.surface.symbols).length,
      changes,
      records,
      impactedCallSiteCount,
      impactedFiles: [...impactedFiles].sort(compareText),
      scannedSourceFiles: mapped.scannedSourceFiles,
    };
  } finally {
    from.cleanup?.();
    to?.cleanup?.();
  }
}
