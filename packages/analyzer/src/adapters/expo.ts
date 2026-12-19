import type { CodeBoundary } from "@zetilace/sieve-graph";
import { DEFAULT_RESOLVER_EXTENSIONS } from "../resolver.js";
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
  isRecord,
  locateStringValue,
  parseJsonc,
  sortNonImportUsages,
  uniqueSortedStrings,
  workspaceFilePath,
  workspaceRelativePath,
} from "./util.js";

const PLATFORM_EXTENSIONS = [
  ".ios.ts",
  ".ios.tsx",
  ".ios.js",
  ".ios.jsx",
  ".android.ts",
  ".android.tsx",
  ".android.js",
  ".android.jsx",
  ".native.ts",
  ".native.tsx",
  ".native.js",
  ".native.jsx",
  ".web.ts",
  ".web.tsx",
  ".web.js",
  ".web.jsx",
];

const EXPO_EXTENSIONS = [...PLATFORM_EXTENSIONS, ...DEFAULT_RESOLVER_EXTENSIONS];

const METRO_MAIN_FIELDS = ["react-native", "browser", "module", "main"];

const METRO_CONDITION_NAMES = ["react-native", "browser", "import", "require", "default"];

function nativePackage(name: string): boolean {
  return name === "react-native" || name.startsWith("react-native-") || name.startsWith("expo-");
}

function rootFiles(context: AdapterContext, pattern: RegExp): string[] {
  return context.files.filter((file) => {
    const relative = workspaceRelativePath(context.workspace.path, file);
    return relative !== undefined && !relative.includes("/") && pattern.test(relative);
  });
}

function packageJsonText(context: AdapterContext): string | undefined {
  return context.contents.get(workspaceFilePath(context.workspace.path, "package.json"));
}

function pluginNamesFromAppJson(
  context: AdapterContext,
  file: string,
  declared: ReadonlySet<string>,
): NonImportUsage[] {
  const text = context.contents.get(file);
  if (text === undefined) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = parseJsonc(text);
  } catch {
    return [];
  }
  if (!isRecord(parsed)) {
    return [];
  }
  const expo = parsed["expo"];
  if (!isRecord(expo)) {
    return [];
  }
  const plugins = expo["plugins"];
  if (!Array.isArray(plugins)) {
    return [];
  }
  const usages: NonImportUsage[] = [];
  for (const entry of plugins) {
    const specifier =
      typeof entry === "string" ? entry : Array.isArray(entry) ? entry[0] : undefined;
    if (typeof specifier !== "string") {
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
      adapter: "expo",
      note: declared.has(packageName) ? "Expo config plugin" : "Expo config plugin (undeclared)",
    });
  }
  return usages;
}

function pluginNamesFromAppConfig(
  context: AdapterContext,
  file: string,
  declared: ReadonlySet<string>,
): NonImportUsage[] {
  const text = context.contents.get(file);
  if (text === undefined) {
    return [];
  }
  const block = /plugins\s*:\s*\[([\s\S]*?)\]/.exec(text);
  if (block === null) {
    return [];
  }
  const usages: NonImportUsage[] = [];
  for (const match of (block[1] ?? "").matchAll(/["']([^"']+)["']/g)) {
    const specifier = match[1];
    if (specifier === undefined) {
      continue;
    }
    const packageName = packageNameFromSpecifier(specifier);
    if (packageName === undefined || !declared.has(packageName)) {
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
      adapter: "expo",
      note: "Expo config plugin",
    });
  }
  return usages;
}

function babelConfigUsages(
  context: AdapterContext,
  file: string,
  declared: ReadonlySet<string>,
): NonImportUsage[] {
  const text = context.contents.get(file);
  if (text === undefined) {
    return [];
  }
  const usages: NonImportUsage[] = [];
  for (const match of text.matchAll(/(?:presets|plugins)\s*:\s*\[([\s\S]*?)\]/g)) {
    for (const literal of (match[1] ?? "").matchAll(/["']([^"']+)["']/g)) {
      const specifier = literal[1];
      if (specifier === undefined) {
        continue;
      }
      const packageName = packageNameFromSpecifier(specifier);
      if (packageName === undefined || !declared.has(packageName)) {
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
        adapter: "expo",
        note: "Babel preset/plugin",
      });
    }
  }
  return usages;
}

function configPresenceUsages(
  context: AdapterContext,
  declared: ReadonlySet<string>,
): NonImportUsage[] {
  const usages: NonImportUsage[] = [];
  for (const file of context.files) {
    const relative = workspaceRelativePath(context.workspace.path, file);
    if (relative === undefined || relative.includes("/")) {
      continue;
    }
    const name = basename(relative);
    if (/^metro\.config\./i.test(name)) {
      const packageName = declared.has("expo")
        ? "expo"
        : declared.has("react-native")
          ? "react-native"
          : undefined;
      if (packageName !== undefined) {
        usages.push({
          packageName,
          specifier: packageName,
          file,
          line: 1,
          column: 1,
          importKind: "config-plugin",
          proof: "ADAPTER",
          boundary: "unknown",
          adapter: "expo",
          note: "Metro config detected",
        });
      }
    }
  }
  return usages;
}

function autolinkUsages(context: AdapterContext, declared: ReadonlySet<string>): NonImportUsage[] {
  const text = packageJsonText(context);
  const packageFile = workspaceFilePath(context.workspace.path, "package.json");
  const hasAutolinkConfig = context.files.some((file) => {
    const name = basename(file);
    return /^react-native\.config\./i.test(name) || name === "expo-module.config.json";
  });
  const note = hasAutolinkConfig
    ? "Native autolinking config present but linking cannot be verified offline"
    : "Native autolinking cannot be verified offline";
  const usages: NonImportUsage[] = [];
  for (const packageName of [...declared].sort()) {
    if (!nativePackage(packageName)) {
      continue;
    }
    const location =
      text === undefined ? { line: 1, column: 1 } : locateStringValue(text, packageName);
    usages.push({
      packageName,
      specifier: packageName,
      file: packageFile,
      line: location.line,
      column: location.column,
      importKind: "autolink-native",
      proof: "INDETERMINATE",
      boundary: "unknown",
      adapter: "expo",
      note,
    });
  }
  return usages;
}

function expoEntryPoints(workspace: AdapterWorkspace): string[] {
  const fileSet = new Set(workspace.files);
  const candidates = new Set<string>([
    "index.js",
    "index.ts",
    "index.tsx",
    "App.js",
    "App.tsx",
    "app/index.ts",
    "app/index.tsx",
    "app/index.js",
    "app/index.jsx",
  ]);
  const packageText = workspace.contents.get(
    workspaceFilePath(workspace.workspace.path, "package.json"),
  );
  if (packageText !== undefined) {
    try {
      const parsed = parseJsonc(packageText);
      if (isRecord(parsed) && typeof parsed["main"] === "string") {
        candidates.add(parsed["main"].replace(/^\.\//, ""));
      }
    } catch {
      // Ignore invalid manifests here; graph diagnostics cover them.
    }
  }
  const entries: string[] = [];
  for (const candidate of candidates) {
    const file = workspaceFilePath(workspace.workspace.path, candidate);
    if (fileSet.has(file)) {
      entries.push(file);
    }
  }
  return uniqueSortedStrings(entries);
}

/**
 * Expo / React Native adapter: platform extension ordering, Metro resolver
 * fields, Expo config plugins, Babel presets/plugins, Metro config, and honest
 * `INDETERMINATE` native autolinking evidence when offline verification fails.
 */
export const expoAdapter: FrameworkAdapter = {
  id: "expo",

  detect(workspace: AdapterWorkspace): boolean {
    const declared = declaredPackageNames(workspace.workspace);
    return declared.has("react-native") || declared.has("expo");
  },

  getEntryPoints(workspace: AdapterWorkspace): string[] {
    return expoEntryPoints(workspace);
  },

  getResolverOverrides() {
    return {
      extensions: [...EXPO_EXTENSIONS],
      mainFields: [...METRO_MAIN_FIELDS],
      conditionNames: [...METRO_CONDITION_NAMES],
    };
  },

  async extractNonImportUsages(context: AdapterContext): Promise<NonImportUsage[]> {
    const declared = declaredPackageNames(context.workspace);
    const usages: NonImportUsage[] = [];
    for (const file of rootFiles(context, /^app\.json$/i)) {
      usages.push(...pluginNamesFromAppJson(context, file, declared));
    }
    for (const file of rootFiles(context, /^app\.config\./i)) {
      usages.push(...pluginNamesFromAppConfig(context, file, declared));
    }
    for (const file of rootFiles(context, /^(?:babel\.config\.|\.babelrc)/i)) {
      usages.push(...babelConfigUsages(context, file, declared));
      if (declared.has("@babel/core")) {
        usages.push({
          packageName: "@babel/core",
          specifier: "@babel/core",
          file,
          line: 1,
          column: 1,
          importKind: "config-plugin",
          proof: "ADAPTER",
          boundary: "unknown",
          adapter: "expo",
          note: "Babel config detected",
        });
      }
    }
    usages.push(...configPresenceUsages(context, declared));
    usages.push(...autolinkUsages(context, declared));
    return sortNonImportUsages(dedupeNonImportUsages(usages));
  },

  classifyBoundary(filePath: string): CodeBoundary {
    const name = basename(filePath);
    if (
      name === "app.json" ||
      name === "expo-module.config.json" ||
      /^(?:app|babel|metro)\.config\./i.test(name) ||
      /^\.babelrc/i.test(name)
    ) {
      return "unknown";
    }
    return "client";
  },

  isConfigFile(filePath: string): boolean {
    const name = basename(filePath);
    return (
      name === "app.json" ||
      name === "expo-module.config.json" ||
      /^(?:app|babel|metro)\.config\./i.test(name) ||
      /^\.babelrc/i.test(name) ||
      /^react-native\.config\./i.test(name)
    );
  },
};
