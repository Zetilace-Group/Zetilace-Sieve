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
  firstCommandToken,
  isConfigFileName,
  isRecord,
  locateStringValue,
  locateText,
  parseJsonc,
  sortNonImportUsages,
  splitCommandSegments,
  uniqueSortedStrings,
  workspaceFilePath,
  workspaceRelativePath,
} from "./util.js";

const SCRIPT_BIN_PACKAGES: Readonly<Record<string, string>> = {
  tsc: "typescript",
  tsserver: "typescript",
  vite: "vite",
  vitest: "vitest",
  tsup: "tsup",
  next: "next",
  expo: "expo",
  eslint: "eslint",
  biome: "@biomejs/biome",
  prettier: "prettier",
  jest: "jest",
  playwright: "playwright",
  storybook: "storybook",
  "react-scripts": "react-scripts",
  tailwindcss: "tailwindcss",
  postcss: "postcss",
  webpack: "webpack",
  rollup: "rollup",
  esbuild: "esbuild",
  swc: "swc",
  babel: "@babel/cli",
};

const PACKAGE_MANAGER_BINARIES = new Set([
  "npm",
  "pnpm",
  "pnpx",
  "yarn",
  "bun",
  "bunx",
  "npx",
  "corepack",
]);

const SHELL_BINARIES = new Set([
  "node",
  "nodejs",
  "sh",
  "bash",
  "zsh",
  "cd",
  "echo",
  "printf",
  "rm",
  "cp",
  "mv",
  "mkdir",
  "touch",
  "true",
  "false",
]);

interface PackageJsonInfo {
  text: string;
  data: Record<string, unknown>;
}

interface ConfigToolRule {
  match: (name: string) => boolean;
  packageName: string;
  note: string;
}

const CONFIG_TOOL_RULES: readonly ConfigToolRule[] = [
  {
    match: (name) => /^vite\.config\./i.test(name),
    packageName: "vite",
    note: "Vite config detected",
  },
  {
    match: (name) => /^vitest\.config\./i.test(name),
    packageName: "vitest",
    note: "Vitest config detected",
  },
  {
    match: (name) => /^tsup\.config\./i.test(name),
    packageName: "tsup",
    note: "tsup config detected",
  },
  {
    match: (name) => /^babel\.config\./i.test(name) || name.startsWith(".babelrc"),
    packageName: "@babel/core",
    note: "Babel config detected",
  },
  {
    match: (name) => /^postcss\.config\./i.test(name) || name.startsWith(".postcssrc"),
    packageName: "postcss",
    note: "PostCSS config detected",
  },
  {
    match: (name) => /^tailwind\.config\./i.test(name),
    packageName: "tailwindcss",
    note: "Tailwind config detected",
  },
  {
    match: (name) => name === "biome.json" || name === "biome.jsonc",
    packageName: "@biomejs/biome",
    note: "Biome config detected",
  },
  {
    match: (name) => /^eslint\.config\./i.test(name) || name.startsWith(".eslintrc"),
    packageName: "eslint",
    note: "ESLint config detected",
  },
  {
    match: (name) => /^prettier\.config\./i.test(name) || name.startsWith(".prettierrc"),
    packageName: "prettier",
    note: "Prettier config detected",
  },
  {
    match: (name) => /^next\.config\./i.test(name),
    packageName: "next",
    note: "Next.js config detected",
  },
];

function readPackageJson(context: AdapterContext): PackageJsonInfo | undefined {
  const file = workspaceFilePath(context.workspace.path, "package.json");
  const text = context.contents.get(file);
  if (text === undefined) {
    return undefined;
  }
  try {
    const parsed = parseJsonc(text);
    if (!isRecord(parsed)) {
      return undefined;
    }
    return { text, data: parsed };
  } catch {
    return undefined;
  }
}

function packageNameForScriptToken(
  token: string,
  declared: ReadonlySet<string>,
): string | undefined {
  if (PACKAGE_MANAGER_BINARIES.has(token) || SHELL_BINARIES.has(token)) {
    return undefined;
  }
  const mapped = SCRIPT_BIN_PACKAGES[token];
  if (mapped !== undefined) {
    return declared.has(mapped) ? mapped : undefined;
  }
  return declared.has(token) ? token : undefined;
}

function collectScriptUsages(
  context: AdapterContext,
  packageJson: PackageJsonInfo,
  declared: ReadonlySet<string>,
): NonImportUsage[] {
  const scriptsValue = packageJson.data["scripts"];
  if (!isRecord(scriptsValue)) {
    return [];
  }
  const usages: NonImportUsage[] = [];
  const scriptNames = Object.keys(scriptsValue).sort();
  for (const scriptName of scriptNames) {
    const command = scriptsValue[scriptName];
    if (typeof command !== "string") {
      continue;
    }
    const scriptLocation = locateStringValue(packageJson.text, scriptName);
    for (const segment of splitCommandSegments(command)) {
      const token = firstCommandToken(segment);
      if (token === undefined) {
        continue;
      }
      const packageName = packageNameForScriptToken(token, declared);
      if (packageName === undefined) {
        continue;
      }
      const location = locateText(packageJson.text, token, Math.max(0, scriptLocation.index));
      usages.push({
        packageName,
        specifier: token,
        file: workspaceFilePath(context.workspace.path, "package.json"),
        line: location.line,
        column: location.column,
        importKind: "script-bin",
        proof: "ADAPTER",
        boundary: "unknown",
        adapter: "node",
        note: `scripts.${scriptName}: ${command}`,
      });
    }
  }
  return usages;
}

function typePackageName(name: string, declared: ReadonlySet<string>): string | undefined {
  if (declared.has(name)) {
    return name;
  }
  const typesName = name.startsWith("@types/") ? name : `@types/${name}`;
  return declared.has(typesName) ? typesName : undefined;
}

function rootConfigFiles(context: AdapterContext): string[] {
  return context.files.filter((file) => {
    const relative = workspaceRelativePath(context.workspace.path, file);
    if (relative === undefined || relative.includes("/")) {
      return false;
    }
    return /^(?:tsconfig|jsconfig)(?:\.[^/]+)?\.json$/i.test(relative);
  });
}

function collectTsconfigUsages(
  context: AdapterContext,
  declared: ReadonlySet<string>,
): NonImportUsage[] {
  const configFiles = rootConfigFiles(context).sort();
  const configFile =
    configFiles.find((file) => basename(file) === "tsconfig.json") ?? configFiles[0];
  if (configFile === undefined) {
    return [];
  }
  const text = context.contents.get(configFile);
  if (text === undefined) {
    return [];
  }
  let data: unknown;
  try {
    data = parseJsonc(text);
  } catch {
    return [];
  }
  if (!isRecord(data)) {
    return [];
  }

  const usages: NonImportUsage[] = [];
  const add = (
    packageName: string,
    specifier: string,
    needle: string,
    importKind: NonImportUsage["importKind"],
    note: string,
  ): void => {
    const location = locateStringValue(text, needle);
    usages.push({
      packageName,
      specifier,
      file: configFile,
      line: location.line,
      column: location.column,
      importKind,
      proof: "ADAPTER",
      boundary: "unknown",
      adapter: "node",
      note,
    });
  };

  const extendsValue = data["extends"];
  const extendsList =
    typeof extendsValue === "string"
      ? [extendsValue]
      : Array.isArray(extendsValue)
        ? extendsValue.filter((entry): entry is string => typeof entry === "string")
        : [];
  for (const specifier of extendsList) {
    const packageName = packageNameFromSpecifier(specifier);
    if (packageName !== undefined && declared.has(packageName)) {
      add(packageName, specifier, specifier, "config-plugin", "TypeScript extends");
    }
  }

  const compilerOptions = data["compilerOptions"];
  if (isRecord(compilerOptions)) {
    const typesValue = compilerOptions["types"];
    if (Array.isArray(typesValue)) {
      for (const typeName of typesValue) {
        if (typeof typeName !== "string") {
          continue;
        }
        const packageName = typePackageName(typeName, declared);
        if (packageName !== undefined) {
          add(packageName, packageName, typeName, "type-only", "TypeScript compiler types");
        }
      }
    }
    const pluginsValue = compilerOptions["plugins"];
    if (Array.isArray(pluginsValue)) {
      for (const plugin of pluginsValue) {
        if (!isRecord(plugin)) {
          continue;
        }
        const name = plugin["name"];
        if (typeof name === "string" && declared.has(name)) {
          add(name, name, name, "config-plugin", "TypeScript compiler plugin");
        }
      }
    }
  }

  if (declared.has("typescript")) {
    usages.push({
      packageName: "typescript",
      specifier: "typescript",
      file: configFile,
      line: 1,
      column: 1,
      importKind: "config-plugin",
      proof: "ADAPTER",
      boundary: "unknown",
      adapter: "node",
      note: "TypeScript configuration",
    });
  }

  return usages;
}

function collectConfigPresenceUsages(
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
    for (const rule of CONFIG_TOOL_RULES) {
      if (!rule.match(name) || !declared.has(rule.packageName)) {
        continue;
      }
      usages.push({
        packageName: rule.packageName,
        specifier: rule.packageName,
        file,
        line: 1,
        column: 1,
        importKind: "config-plugin",
        proof: "ADAPTER",
        boundary: "unknown",
        adapter: "node",
        note: rule.note,
      });
    }
  }
  return usages;
}

function packageEntryPoints(workspace: AdapterWorkspace): string[] {
  const fileSet = new Set(workspace.files);
  const candidates = new Set<string>([
    "src/index.ts",
    "src/index.tsx",
    "src/index.js",
    "src/index.jsx",
    "src/main.ts",
    "src/main.js",
    "index.ts",
    "index.tsx",
    "index.js",
    "index.jsx",
    "server.ts",
    "server.js",
  ]);

  const packageFile = workspaceFilePath(workspace.workspace.path, "package.json");
  const packageText = workspace.contents.get(packageFile);
  if (packageText !== undefined) {
    try {
      const parsed = parseJsonc(packageText);
      if (isRecord(parsed)) {
        for (const field of ["main", "module"]) {
          const value = parsed[field];
          if (typeof value === "string") {
            candidates.add(value.replace(/^\.\//, ""));
          }
        }
        const bin = parsed["bin"];
        if (typeof bin === "string") {
          candidates.add(bin.replace(/^\.\//, ""));
        } else if (isRecord(bin)) {
          for (const value of Object.values(bin)) {
            if (typeof value === "string") {
              candidates.add(value.replace(/^\.\//, ""));
            }
          }
        }
      }
    } catch {
      // Invalid manifests are reported by the graph engine; adapters stay quiet.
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
 * Baseline adapter: package scripts, TypeScript configuration, common config
 * files, and conventional Node entry points. It is active for every workspace.
 */
export const nodeAdapter: FrameworkAdapter = {
  id: "node",

  detect(): boolean {
    return true;
  },

  getEntryPoints(workspace: AdapterWorkspace): string[] {
    return packageEntryPoints(workspace);
  },

  getResolverOverrides() {
    return {};
  },

  async extractNonImportUsages(context: AdapterContext): Promise<NonImportUsage[]> {
    const declared = declaredPackageNames(context.workspace);
    const packageJson = readPackageJson(context);
    const usages: NonImportUsage[] = [];
    if (packageJson !== undefined) {
      usages.push(...collectScriptUsages(context, packageJson, declared));
    }
    usages.push(...collectTsconfigUsages(context, declared));
    usages.push(...collectConfigPresenceUsages(context, declared));
    return sortNonImportUsages(dedupeNonImportUsages(usages));
  },

  isConfigFile(filePath: string): boolean {
    return isConfigFileName(basename(filePath));
  },
};
