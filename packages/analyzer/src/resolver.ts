import { createRequire } from "node:module";
import path from "node:path";

import type { WorkspaceInfo } from "@zetilace/sieve-graph";
import type { NapiResolveOptions, ResolveResult, ResolverFactory } from "oxc-resolver";

import { relativePosixPath, toPosixPath } from "./paths.js";
import {
  isNodeBuiltin,
  isRelativeOrAbsoluteSpecifier,
  packageNameFromSpecifier,
} from "./specifier.js";

export type ResolvedModuleKind =
  "local" | "internal-workspace" | "external" | "builtin" | "unresolved";

export interface ResolvedModuleReference {
  readonly specifier: string;
  readonly kind: ResolvedModuleKind;
  readonly packageName?: string;
  /** POSIX path relative to the repository root when resolution found a file. */
  readonly resolvedPath?: string;
  readonly workspaceName?: string;
  readonly builtinName?: string;
}

export interface ResolverOverrides {
  extensions?: readonly string[];
  mainFields?: readonly string[];
  conditionNames?: readonly string[];
  alias?: Readonly<Record<string, string | readonly string[]>>;
  preferRelative?: boolean;
}

export interface ModuleResolverOptions {
  rootDir: string;
  workspaces?: readonly WorkspaceInfo[];
  overrides?: ResolverOverrides;
}

export interface ModuleResolver {
  readonly rootDir: string;
  resolve(fromFile: string, specifier: string): ResolvedModuleReference;
}

export const DEFAULT_RESOLVER_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".d.ts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".node",
] as const;

export const DEFAULT_RESOLVER_MAIN_FIELDS = ["module", "main"] as const;

export const DEFAULT_RESOLVER_CONDITION_NAMES = ["import", "require", "node", "default"] as const;

type OxcResolverModule = typeof import("oxc-resolver");

let cachedResolverModule: OxcResolverModule | undefined;

function loadResolverModule(): OxcResolverModule {
  if (cachedResolverModule === undefined) {
    const nodeRequire = createRequire(import.meta.url);
    cachedResolverModule = nodeRequire("oxc-resolver") as OxcResolverModule;
  }
  return cachedResolverModule;
}

function normalizeWorkspacePath(workspacePath: string): string {
  const posix = toPosixPath(workspacePath);
  return posix === "" ? "." : posix;
}

function isInsideNodeModules(absolutePath: string): boolean {
  return toPosixPath(absolutePath).split("/").includes("node_modules");
}

function tryResolve(
  factory: ResolverFactory,
  fromAbsoluteFile: string,
  specifier: string,
): string | undefined {
  let result: ResolveResult;
  try {
    result = factory.resolveFileSync(fromAbsoluteFile, specifier);
  } catch {
    return undefined;
  }
  return typeof result.path === "string" && result.path.length > 0 ? result.path : undefined;
}

/**
 * Creates a synchronous module resolver backed by `oxc-resolver`
 * (`tsconfig.json` paths, package `exports`/`imports`, extensions, aliases).
 *
 * `oxc-resolver` is loaded lazily so AST-only usage never initializes the
 * native/WASI binding.
 */
export function createModuleResolver(options: ModuleResolverOptions): ModuleResolver {
  const rootDir = path.resolve(options.rootDir);
  const overrides = options.overrides ?? {};
  const resolverOptions: NapiResolveOptions = {
    tsconfig: "auto",
    extensions: [...(overrides.extensions ?? DEFAULT_RESOLVER_EXTENSIONS)],
    mainFields: [...(overrides.mainFields ?? DEFAULT_RESOLVER_MAIN_FIELDS)],
    conditionNames: [...(overrides.conditionNames ?? DEFAULT_RESOLVER_CONDITION_NAMES)],
  };
  if (overrides.preferRelative !== undefined) {
    resolverOptions.preferRelative = overrides.preferRelative;
  }
  if (overrides.alias !== undefined) {
    const alias: Record<string, string[]> = {};
    for (const key of Object.keys(overrides.alias)) {
      const value = overrides.alias[key];
      if (value !== undefined) {
        alias[key] = typeof value === "string" ? [value] : [...value];
      }
    }
    resolverOptions.alias = alias;
  }

  const resolverModule = loadResolverModule();
  const factory = new resolverModule.ResolverFactory(resolverOptions);

  const workspaceByName = new Map<string, WorkspaceInfo>();
  for (const workspace of options.workspaces ?? []) {
    workspaceByName.set(workspace.name, workspace);
  }

  return {
    rootDir,
    resolve(fromFile: string, specifier: string): ResolvedModuleReference {
      if (isNodeBuiltin(specifier)) {
        return { specifier, kind: "builtin", builtinName: specifier };
      }

      const fromAbsoluteFile = path.resolve(rootDir, fromFile);
      const packageName = packageNameFromSpecifier(specifier);
      if (packageName !== undefined) {
        const targetWorkspace = workspaceByName.get(packageName);
        if (targetWorkspace !== undefined) {
          return {
            specifier,
            kind: "internal-workspace",
            packageName,
            resolvedPath: normalizeWorkspacePath(targetWorkspace.path),
            workspaceName: targetWorkspace.name,
          };
        }
      }

      const resolvedAbsolute = tryResolve(factory, fromAbsoluteFile, specifier);
      if (resolvedAbsolute !== undefined) {
        const resolvedPath = relativePosixPath(rootDir, resolvedAbsolute);
        if (packageName !== undefined && isInsideNodeModules(resolvedAbsolute)) {
          return { specifier, kind: "external", packageName, resolvedPath };
        }
        return { specifier, kind: "local", resolvedPath };
      }

      if (isRelativeOrAbsoluteSpecifier(specifier) || specifier.startsWith("#")) {
        return { specifier, kind: "unresolved" };
      }
      if (packageName !== undefined) {
        return { specifier, kind: "external", packageName };
      }
      return { specifier, kind: "unresolved" };
    },
  };
}
