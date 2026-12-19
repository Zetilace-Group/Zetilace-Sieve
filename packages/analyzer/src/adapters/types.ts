import type {
  AdapterId,
  CodeBoundary,
  ImportKind,
  ProofStrength,
  WorkspaceInfo,
} from "@zetilace/sieve-graph";

import type { ResolverOverrides } from "../resolver.js";

/**
 * One workspace plus the files and preloaded text contents that framework
 * adapters inspect. File paths are repository-relative POSIX paths.
 */
export interface AdapterWorkspace {
  rootDir: string;
  workspace: WorkspaceInfo;
  files: readonly string[];
  /** Preloaded contents for manifests, configs, and HTML entry points. */
  contents: ReadonlyMap<string, string>;
}

export interface AdapterContext extends AdapterWorkspace {
  readFile(relativePath: string): Promise<string | undefined>;
  readJson(relativePath: string): Promise<unknown | undefined>;
  hasFile(relativePath: string): boolean;
}

/**
 * A package reference proven by a non-import mechanism: a `package.json`
 * script, a config file, a TypeScript `extends`/`types` entry, a framework
 * plugin, or native autolinking.
 */
export interface NonImportUsage {
  packageName: string;
  specifier: string;
  /** Repository-relative POSIX path of the evidence file. */
  file: string;
  line: number;
  column: number;
  importKind: ImportKind;
  proof: ProofStrength;
  boundary: CodeBoundary;
  adapter: AdapterId;
  note?: string;
}

export interface FrameworkAdapter {
  readonly id: AdapterId;
  detect(workspace: AdapterWorkspace): boolean;
  getEntryPoints(workspace: AdapterWorkspace): string[];
  getResolverOverrides(workspace: AdapterWorkspace): ResolverOverrides;
  extractNonImportUsages(context: AdapterContext): Promise<NonImportUsage[]>;
  classifyBoundary?(filePath: string, sourceText: string): CodeBoundary;
  isConfigFile?(filePath: string): boolean;
}
