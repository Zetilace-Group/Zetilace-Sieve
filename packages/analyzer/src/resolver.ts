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

const DEFAULT_RESOLVER_EXTENSION_ALIAS: Readonly<Record<string, string[]>> = {
  ".js": [".ts", ".tsx", ".d.ts", ".js", ".jsx"],
  ".jsx": [".tsx", ".jsx"],
  ".mjs": [".mts", ".mjs"],
  ".cjs": [".cts", ".cjs"],
};

type OxcResolverModule = typeof import("oxc-resolver");

let cachedResolverModule: OxcResolverModule | undefined;

function loadResolverModule(): OxcResolverModule {
  if (cachedResolverModule === undefined) {
    const nodeRequire = createRequire(import.meta.url);
    // Node prints an ExperimentalWarning when the WASI fallback binding loads.
    // It is a platform detail on Termux/Android, not a CLI concern, so filter
    // only that exact warning while the resolver initializes.
    const originalEmitWarning = process.emitWarning;
    process.emitWarning = ((warning: string | Error, ...args: unknown[]) => {
      const message = typeof warning === "string" ? warning : warning.message;
      if (message.startsWith("WASI is an experimental feature")) {
        return;
      }
      Reflect.apply(originalEmitWarning, process, [warning, ...args]);
    }) as typeof process.emitWarning;
    try {
      try {
        cachedResolverModule = nodeRequire("oxc-resolver") as OxcResolverModule;
      } catch (primaryError) {
        // Platforms where the native addon is unavailable (for example Termux
        // ARM64) skip oxc-resolver's optional WASI package during install. The
        // explicit dependency below guarantees the fallback can still load.
        try {
          const wasmBinding = nodeRequire("@oxc-resolver/binding-wasm32-wasi") as unknown;
          if (
            typeof wasmBinding !== "object" ||
            wasmBinding === null ||
            !("ResolverFactory" in wasmBinding) ||
            typeof wasmBinding.ResolverFactory !== "function"
          ) {
            throw primaryError;
          }
          cachedResolverModule = wasmBinding as OxcResolverModule;
        } catch {
          throw primaryError;
        }
      }
    } finally {
      process.emitWarning = originalEmitWarning;
    }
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

function isWithinRoot(rootDir: string, absolutePath: string): boolean {
  const relative = path.relative(rootDir, absolutePath);
  return (
    relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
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
    extensionAlias: { ...DEFAULT_RESOLVER_EXTENSION_ALIAS },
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
          // Do not leak node_modules paths from outside the analyzed repository
          // (for example a parent monorepo's hoisted store) into evidence.
          return isWithinRoot(rootDir, resolvedAbsolute)
            ? { specifier, kind: "external", packageName, resolvedPath }
            : { specifier, kind: "external", packageName };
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
