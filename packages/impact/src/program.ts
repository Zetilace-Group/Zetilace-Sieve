import path from "node:path";

import type ts from "typescript";

export type TsModule = typeof import("typescript");

/** Lazily loads the TypeScript compiler API only when impact analysis runs. */
export async function loadTypeScript(): Promise<TsModule> {
  const imported = await import("typescript");
  const maybeDefault = (imported as { default?: TsModule }).default;
  return maybeDefault ?? (imported as unknown as TsModule);
}

/**
 * Builds compiler options from the nearest tsconfig without loading repository
 * diagnostics. Falls back to sensible ESM/JSX defaults.
 */
export function buildCompilerOptions(compiler: TsModule, directory: string): ts.CompilerOptions {
  const defaults: ts.CompilerOptions = {
    target: compiler.ScriptTarget.ES2022,
    module: compiler.ModuleKind.ESNext,
    moduleResolution: compiler.ModuleResolutionKind.Bundler,
    jsx: compiler.JsxEmit.Preserve,
    allowJs: true,
    esModuleInterop: true,
    resolveJsonModule: true,
    skipLibCheck: true,
    noEmit: true,
    strict: false,
  };

  const configPath = compiler.findConfigFile(directory, compiler.sys.fileExists, "tsconfig.json");
  if (configPath === undefined) {
    return defaults;
  }
  const read = compiler.readConfigFile(configPath, compiler.sys.readFile);
  if (read.error !== undefined || read.config === undefined) {
    return defaults;
  }
  const parsed = compiler.parseJsonConfigFileContent(
    read.config,
    compiler.sys,
    path.dirname(configPath),
    undefined,
    configPath,
  );
  return {
    ...defaults,
    ...parsed.options,
    allowJs: true,
    noEmit: true,
    skipLibCheck: true,
  };
}

/** Normalizes an absolute path for cross-program declaration identity keys. */
export function declarationFileKey(filePath: string): string {
  return path.resolve(filePath).split(path.sep).join("/");
}

export function declarationKey(filePath: string, start: number): string {
  return `${declarationFileKey(filePath)}:${start}`;
}

/** Converts an absolute path to a stable repository-relative POSIX path. */
export function toRepoRelativePath(rootAbs: string, absolutePath: string): string {
  const relative = path.relative(rootAbs, absolutePath).split(path.sep).join("/");
  if (relative.length > 0 && relative !== ".." && !relative.startsWith("../")) {
    return relative.startsWith("./") ? relative.slice(2) : relative;
  }
  const absolutePosix = path.resolve(absolutePath).split(path.sep).join("/");
  const marker = "/node_modules/";
  const index = absolutePosix.lastIndexOf(marker);
  if (index !== -1) {
    return absolutePosix.slice(index + 1);
  }
  return path.posix.basename(absolutePosix);
}
