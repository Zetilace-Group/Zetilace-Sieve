import type { CodeBoundary } from "@zetilace/sieve-graph";

import type { AdapterWorkspace, FrameworkAdapter } from "./types.js";
import {
  basename,
  declaredPackageNames,
  isConfigFileName,
  uniqueSortedStrings,
  workspaceFilePath,
} from "./util.js";

function normalizeHtmlSource(source: string): string | undefined {
  if (/^[a-z][a-z0-9+.-]*:/i.test(source) || source.startsWith("//")) {
    return undefined;
  }
  const withoutQuery = source.split(/[?#]/, 1)[0] ?? "";
  const normalized = withoutQuery.replace(/^\.\//, "").replace(/^\/+/, "");
  return normalized.length > 0 ? normalized : undefined;
}

function htmlEntryPoints(workspace: AdapterWorkspace): string[] {
  const fileSet = new Set(workspace.files);
  const entries: string[] = [];
  for (const file of workspace.files) {
    if (basename(file) !== "index.html") {
      continue;
    }
    entries.push(file);
    const text = workspace.contents.get(file);
    if (text === undefined) {
      continue;
    }
    for (const match of text.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      const source = match[1];
      if (source === undefined) {
        continue;
      }
      const normalized = normalizeHtmlSource(source);
      if (normalized === undefined) {
        continue;
      }
      const candidate = workspaceFilePath(workspace.workspace.path, normalized);
      if (fileSet.has(candidate)) {
        entries.push(candidate);
      }
    }
  }
  return entries;
}

/**
 * React (Vite/SPA) adapter: HTML script entry discovery, conventional
 * `src/main.*` / `src/index.*` entries, and client boundary tagging.
 */
export const reactAdapter: FrameworkAdapter = {
  id: "react",

  detect(workspace: AdapterWorkspace): boolean {
    const declared = declaredPackageNames(workspace.workspace);
    if (!declared.has("react")) {
      return false;
    }
    if (declared.has("next") || declared.has("react-native") || declared.has("expo")) {
      return false;
    }
    return (
      declared.has("vite") ||
      declared.has("react-dom") ||
      workspace.files.some((file) => basename(file) === "index.html")
    );
  },

  getEntryPoints(workspace: AdapterWorkspace): string[] {
    const fileSet = new Set(workspace.files);
    const entries = htmlEntryPoints(workspace);
    const conventional = [
      "src/main.ts",
      "src/main.tsx",
      "src/main.js",
      "src/main.jsx",
      "src/index.ts",
      "src/index.tsx",
      "src/index.js",
      "src/index.jsx",
    ];
    for (const candidate of conventional) {
      const file = workspaceFilePath(workspace.workspace.path, candidate);
      if (fileSet.has(file)) {
        entries.push(file);
      }
    }
    return uniqueSortedStrings(entries);
  },

  getResolverOverrides() {
    return {};
  },

  async extractNonImportUsages() {
    return [];
  },

  classifyBoundary(filePath: string): CodeBoundary {
    return isConfigFileName(basename(filePath)) ? "unknown" : "client";
  },

  isConfigFile(): boolean {
    return false;
  },
};
