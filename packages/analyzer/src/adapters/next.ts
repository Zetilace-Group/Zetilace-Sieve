import type { CodeBoundary } from "@zetilace/sieve-graph";
import { packageNameFromSpecifier } from "../specifier.js";
import type {
  AdapterContext,
  AdapterWorkspace,
  FrameworkAdapter,
  NonImportUsage,
} from "./types.js";
import {
  basename,
  declaredPackageNames,
  dedupeNonImportUsages,
  isSourceFile,
  locateStringValue,
  sortNonImportUsages,
  uniqueSortedStrings,
  withoutSourceExtension,
  workspaceFilePath,
  workspaceRelativePath,
} from "./util.js";

const APP_ROUTER_CONVENTIONS = new Set([
  "page",
  "layout",
  "loading",
  "error",
  "not-found",
  "global-error",
  "route",
  "template",
  "default",
  "middleware",
  "instrumentation",
  "opengraph-image",
  "twitter-image",
  "sitemap",
  "robots",
  "manifest",
]);

const PAGES_SERVER_MARKERS = ["getServerSideProps", "getStaticProps", "getStaticPaths"];

function isAppRouterPath(segments: readonly string[]): boolean {
  return segments[0] === "app" || (segments[0] === "src" && segments[1] === "app");
}

function isPagesRouterPath(segments: readonly string[]): boolean {
  return segments[0] === "pages" || (segments[0] === "src" && segments[1] === "pages");
}

function isNextEntryFile(workspace: AdapterWorkspace, file: string): boolean {
  const relative = workspaceRelativePath(workspace.workspace.path, file);
  if (relative === undefined) {
    return false;
  }
  const name = basename(relative);
  if (!isSourceFile(name)) {
    return false;
  }
  const segments = relative.split("/");
  const base = withoutSourceExtension(name);
  if (isAppRouterPath(segments)) {
    return APP_ROUTER_CONVENTIONS.has(base);
  }
  if (isPagesRouterPath(segments)) {
    return true;
  }
  return (base === "middleware" || base === "instrumentation") && segments.length === 1;
}

function firstDirective(sourceText: string): CodeBoundary | undefined {
  const stripped = sourceText.replace(
    /^\s*(?:(?:\/\/[^\n]*(?:\n|$))|(?:\/\*[\s\S]*?\*\/\s*))*/,
    "",
  );
  const match = /^["']use (client|server)["']\s*;?/.exec(stripped);
  if (match?.[1] === "client") {
    return "client";
  }
  if (match?.[1] === "server") {
    return "server";
  }
  return undefined;
}

function typePackageName(name: string, declared: ReadonlySet<string>): string | undefined {
  if (declared.has(name)) {
    return name;
  }
  const typesName = name.startsWith("@types/") ? name : `@types/${name}`;
  return declared.has(typesName) ? typesName : undefined;
}

function rootFiles(context: AdapterContext, pattern: RegExp): string[] {
  return context.files.filter((file) => {
    const relative = workspaceRelativePath(context.workspace.path, file);
    return relative !== undefined && !relative.includes("/") && pattern.test(relative);
  });
}

function collectNextConfigUsages(context: AdapterContext): NonImportUsage[] {
  const usages: NonImportUsage[] = [];
  for (const file of rootFiles(context, /^next\.config\./i)) {
    const text = context.contents.get(file);
    if (text === undefined) {
      continue;
    }
    const block = /transpilePackages\s*:\s*\[([\s\S]*?)\]/.exec(text);
    if (block === null) {
      continue;
    }
    const body = block[1] ?? "";
    for (const match of body.matchAll(/["']([^"']+)["']/g)) {
      const specifier = match[1];
      if (specifier === undefined) {
        continue;
      }
      const packageName = packageNameFromSpecifier(specifier);
      if (packageName === undefined) {
        continue;
      }
      const location = locateStringValue(text, specifier);
      usages.push({
        packageName,
        specifier,
        file,
        line: location.line,
        column: location.column,
        importKind: "config-plugin",
        proof: "ADAPTER",
        boundary: "unknown",
        adapter: "next",
        note: "next.config transpilePackages",
      });
    }
  }
  return usages;
}

function collectNextEnvUsages(
  context: AdapterContext,
  declared: ReadonlySet<string>,
): NonImportUsage[] {
  const usages: NonImportUsage[] = [];
  for (const file of rootFiles(context, /^next-env\.d\.ts$/i)) {
    const text = context.contents.get(file);
    if (text === undefined) {
      continue;
    }
    for (const match of text.matchAll(/\/\/\/\s*<reference\s+types\s*=\s*["']([^"']+)["']/g)) {
      const specifier = match[1];
      if (specifier === undefined) {
        continue;
      }
      const rawName = packageNameFromSpecifier(specifier);
      if (rawName === undefined) {
        continue;
      }
      const packageName = typePackageName(rawName, declared);
      if (packageName === undefined) {
        continue;
      }
      const location = locateStringValue(text, specifier);
      usages.push({
        packageName,
        specifier,
        file,
        line: location.line,
        column: location.column,
        importKind: "type-only",
        proof: "ADAPTER",
        boundary: "unknown",
        adapter: "next",
        note: "TypeScript reference types",
      });
    }
  }
  return usages;
}

function collectRuntimeRequirementUsages(
  context: AdapterContext,
  declared: ReadonlySet<string>,
): NonImportUsage[] {
  if (!declared.has("react-dom")) {
    return [];
  }
  const packageFile = workspaceFilePath(context.workspace.path, "package.json");
  const text = context.contents.get(packageFile);
  const location =
    text === undefined ? { line: 1, column: 1 } : locateStringValue(text, "react-dom");
  return [
    {
      packageName: "react-dom",
      specifier: "react-dom",
      file: packageFile,
      line: location.line,
      column: location.column,
      importKind: "config-plugin",
      proof: "ADAPTER",
      boundary: "unknown",
      adapter: "next",
      note: "Required by Next.js runtime",
    },
  ];
}

/**
 * Next.js adapter (App Router + Pages Router): convention entry points,
 * `next.config.*` transpilation, `next-env.d.ts` type references, required
 * React DOM runtime, and client/server/shared boundary classification.
 */
export const nextAdapter: FrameworkAdapter = {
  id: "next",

  detect(workspace: AdapterWorkspace): boolean {
    return declaredPackageNames(workspace.workspace).has("next");
  },

  getEntryPoints(workspace: AdapterWorkspace): string[] {
    return uniqueSortedStrings(workspace.files.filter((file) => isNextEntryFile(workspace, file)));
  },

  getResolverOverrides() {
    return {};
  },

  async extractNonImportUsages(context: AdapterContext): Promise<NonImportUsage[]> {
    const declared = declaredPackageNames(context.workspace);
    const usages = [
      ...collectNextConfigUsages(context),
      ...collectNextEnvUsages(context, declared),
      ...collectRuntimeRequirementUsages(context, declared),
    ];
    return sortNonImportUsages(dedupeNonImportUsages(usages));
  },

  classifyBoundary(filePath: string, sourceText: string): CodeBoundary {
    const name = basename(filePath);
    if (/^next\.config\./i.test(name) || name === "next-env.d.ts") {
      return "unknown";
    }
    const directive = firstDirective(sourceText);
    if (directive !== undefined) {
      return directive;
    }
    const segments = filePath.replaceAll("\\", "/").split("/");
    const base = withoutSourceExtension(name);
    if (isAppRouterPath(segments) && APP_ROUTER_CONVENTIONS.has(base)) {
      return "server";
    }
    if (isPagesRouterPath(segments)) {
      return PAGES_SERVER_MARKERS.some((marker) => sourceText.includes(marker))
        ? "server"
        : "shared";
    }
    if (base === "middleware" || base === "instrumentation") {
      return "server";
    }
    return "shared";
  },

  isConfigFile(filePath: string): boolean {
    const name = basename(filePath);
    return /^next\.config\./i.test(name) || name === "next-env.d.ts";
  },
};
