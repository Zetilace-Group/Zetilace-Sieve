import fs from "node:fs";
import path from "node:path";

import {
  type AdapterSelection,
  classifyWorkspaceBoundary,
  collectWorkspaceAdapterPlan,
  packageNameFromSpecifier,
  type WorkspaceAdapterPlan,
} from "@zetilace/sieve-analyzer";
import {
  type CodeBoundary,
  compareText,
  compareVersions,
  type DependencyGraph,
  type ReachabilityProof,
  type WorkspaceInfo,
} from "@zetilace/sieve-graph";
import { matchGraphVulnerabilities, type VulnerableDependencyMatch } from "@zetilace/sieve-intel";
import type ts from "typescript";

import {
  buildCompilerOptions,
  loadTypeScript,
  type TsModule,
  toRepoRelativePath,
} from "./program.js";
import type { ReachabilityAnalysisResult, ReachabilityOptions } from "./types.js";

interface CallChainEntry {
  file: string;
  line: number;
  symbol: string;
}

interface MatchGroup {
  key: string;
  advisoryId: string;
  packageName: string;
  affectedVersion: string;
  symbols: string[];
  matches: VulnerableDependencyMatch[];
  workspaces: Set<string>;
}

interface InternalHit {
  groupKey: string;
  calledSymbol: string;
  entryPoint: string;
  boundary: CodeBoundary;
  callChain: CallChainEntry[];
}

interface InternalDynamic {
  workspace: string;
  packageName: string;
  entryPoint: string;
  boundary: CodeBoundary;
  callChain: CallChainEntry[];
  file: string;
  line: number;
  expression: string;
}

interface InternalBarrier {
  workspace: string;
  entryPoint: string;
  boundary: CodeBoundary;
  callChain: CallChainEntry[];
  file: string;
  line: number;
  kind: string;
}

interface WorkspaceAnalysis {
  hits: InternalHit[];
  dynamics: InternalDynamic[];
  barriers: InternalBarrier[];
  importedFiles: Map<string, Set<string>>;
}

interface FileInfo {
  rel: string;
  boundary: CodeBoundary;
}

interface FileBindings {
  packageBindings: Map<ts.Symbol, Set<string>>;
  importedPackages: Set<string>;
}

interface FrameContext {
  entryPoint: string;
  currentFile: ts.SourceFile;
  currentFileInfo: FileInfo;
  effectiveBoundary: CodeBoundary;
  callPath: CallChainEntry[];
}

interface WorkspaceAnalysisInput {
  compiler: TsModule;
  rootAbs: string;
  workspace: WorkspaceInfo;
  graph: DependencyGraph;
  groups: readonly MatchGroup[];
  adapter?: AdapterSelection;
}

interface WorkspaceAnalysisOutcome {
  programCreated: boolean;
  result: WorkspaceAnalysis;
}

function emptyWorkspaceAnalysis(): WorkspaceAnalysis {
  return {
    hits: [],
    dynamics: [],
    barriers: [],
    importedFiles: new Map(),
  };
}

function groupKey(match: VulnerableDependencyMatch): string {
  return `${match.advisoryId}\u0000${match.packageName}\u0000${match.version}`;
}

function buildGroups(matches: readonly VulnerableDependencyMatch[]): Map<string, MatchGroup> {
  const groups = new Map<string, MatchGroup>();
  for (const match of matches) {
    const key = groupKey(match);
    let group = groups.get(key);
    if (group === undefined) {
      group = {
        key,
        advisoryId: match.advisoryId,
        packageName: match.packageName,
        affectedVersion: match.version,
        symbols: [],
        matches: [],
        workspaces: new Set<string>(),
      };
      groups.set(key, group);
    }
    group.matches.push(match);
  }
  for (const group of groups.values()) {
    const symbols = new Set<string>();
    for (const match of group.matches) {
      for (const symbol of match.affectedSymbols) {
        symbols.add(symbol);
      }
    }
    group.symbols = [...symbols].sort(compareText);
  }
  return groups;
}

/**
 * Computes the nodes reachable from each workspace origin. Traversal also
 * crosses internal workspace nodes into their own manifests' dependencies.
 */
function computeWorkspaceReachability(graph: DependencyGraph): Map<string, Set<string>> {
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = adjacency.get(edge.from);
    if (list === undefined) {
      adjacency.set(edge.from, [edge.to]);
    } else {
      list.push(edge.to);
    }
  }
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const result = new Map<string, Set<string>>();

  for (const workspace of graph.workspaces) {
    const visited = new Set<string>();
    const queue: string[] = [`workspace:${workspace.name}`];
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined || visited.has(current)) {
        continue;
      }
      visited.add(current);
      const node = nodeById.get(current);
      if (node?.isInternal) {
        const internalOrigin = `workspace:${node.name}`;
        if (!visited.has(internalOrigin)) {
          queue.push(internalOrigin);
        }
      }
      for (const next of adjacency.get(current) ?? []) {
        if (!visited.has(next)) {
          queue.push(next);
        }
      }
    }
    result.set(workspace.name, visited);
  }
  return result;
}

function addPackages(target: Set<string>, source: ReadonlySet<string> | undefined): void {
  if (source === undefined) {
    return;
  }
  for (const value of source) {
    target.add(value);
  }
}

function compareCallChainEntries(a: CallChainEntry, b: CallChainEntry): number {
  return compareText(a.file, b.file) || a.line - b.line || compareText(a.symbol, b.symbol);
}

function compareCallChains(a: readonly CallChainEntry[], b: readonly CallChainEntry[]): number {
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const entryA = a[index];
    const entryB = b[index];
    if (entryA === undefined || entryB === undefined) {
      continue;
    }
    const compared = compareCallChainEntries(entryA, entryB);
    if (compared !== 0) {
      return compared;
    }
  }
  return a.length - b.length;
}

function compareHits(a: InternalHit, b: InternalHit): number {
  return (
    compareText(a.entryPoint, b.entryPoint) ||
    compareText(a.boundary, b.boundary) ||
    compareCallChains(a.callChain, b.callChain) ||
    compareText(a.calledSymbol, b.calledSymbol)
  );
}

function compareDynamics(a: InternalDynamic, b: InternalDynamic): number {
  return (
    compareText(a.file, b.file) ||
    a.line - b.line ||
    compareText(a.expression, b.expression) ||
    compareText(a.entryPoint, b.entryPoint) ||
    compareText(a.boundary, b.boundary) ||
    compareCallChains(a.callChain, b.callChain)
  );
}

function compareBarriers(a: InternalBarrier, b: InternalBarrier): number {
  return (
    compareText(a.file, b.file) ||
    a.line - b.line ||
    compareText(a.kind, b.kind) ||
    compareText(a.entryPoint, b.entryPoint) ||
    compareText(a.boundary, b.boundary) ||
    compareCallChains(a.callChain, b.callChain)
  );
}

function mergeBoundary(childBoundary: CodeBoundary, callerBoundary: CodeBoundary): CodeBoundary {
  if (childBoundary === "client" || childBoundary === "server") {
    return childBoundary;
  }
  if (callerBoundary === "client" || callerBoundary === "server") {
    return callerBoundary;
  }
  if (callerBoundary === "shared") {
    return "shared";
  }
  return childBoundary;
}

function sanitizeSymbolText(value: string): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  return collapsed.length > 160 ? `${collapsed.slice(0, 157)}...` : collapsed;
}

function compareOptionalText(left: string | undefined, right: string | undefined): number {
  if (left === undefined && right === undefined) {
    return 0;
  }
  if (left === undefined) {
    return -1;
  }
  if (right === undefined) {
    return 1;
  }
  return compareText(left, right);
}

function compareProofs(a: ReachabilityProof, b: ReachabilityProof): number {
  return (
    compareText(a.advisoryId, b.advisoryId) ||
    compareText(a.packageName, b.packageName) ||
    compareVersions(a.affectedVersion, b.affectedVersion) ||
    compareText(a.status, b.status) ||
    compareOptionalText(a.entryPoint, b.entryPoint) ||
    compareOptionalText(a.boundary, b.boundary) ||
    compareText(a.reason, b.reason)
  );
}

function relativeWorkspaceDir(rootAbs: string, workspace: WorkspaceInfo): string {
  return workspace.path === "." || workspace.path === ""
    ? rootAbs
    : path.join(rootAbs, workspace.path);
}

function normalizeAbsolute(filePath: string): string {
  return path.resolve(filePath);
}

function declarationKey(declaration: ts.Declaration): string {
  const sourceFile = declaration.getSourceFile();
  return `${normalizeAbsolute(sourceFile.fileName)}:${declaration.getStart(sourceFile)}`;
}

function isFunctionLikeExpression(compiler: TsModule, node: ts.Expression): boolean {
  const unwrapped = unwrapExpression(compiler, node);
  return compiler.isArrowFunction(unwrapped) || compiler.isFunctionExpression(unwrapped);
}

function unwrapExpression(compiler: TsModule, node: ts.Expression): ts.Expression {
  let current = node;
  for (let depth = 0; depth < 16; depth += 1) {
    if (
      compiler.isParenthesizedExpression(current) ||
      compiler.isAsExpression(current) ||
      compiler.isTypeAssertionExpression(current) ||
      compiler.isSatisfiesExpression(current) ||
      compiler.isNonNullExpression(current)
    ) {
      current = current.expression;
      continue;
    }
    break;
  }
  return current;
}

function functionBodyFromDeclaration(
  compiler: TsModule,
  declaration: ts.Declaration,
): ts.ConciseBody | undefined {
  if (
    compiler.isFunctionDeclaration(declaration) ||
    compiler.isMethodDeclaration(declaration) ||
    compiler.isConstructorDeclaration(declaration) ||
    compiler.isGetAccessorDeclaration(declaration) ||
    compiler.isSetAccessorDeclaration(declaration)
  ) {
    return declaration.body;
  }
  if (compiler.isArrowFunction(declaration) || compiler.isFunctionExpression(declaration)) {
    return declaration.body;
  }
  if (
    (compiler.isVariableDeclaration(declaration) ||
      compiler.isPropertyDeclaration(declaration) ||
      compiler.isPropertyAssignment(declaration)) &&
    declaration.initializer !== undefined
  ) {
    const initializer = unwrapExpression(compiler, declaration.initializer);
    if (compiler.isArrowFunction(initializer) || compiler.isFunctionExpression(initializer)) {
      return initializer.body;
    }
  }
  return undefined;
}

function hasModifier(compiler: TsModule, node: ts.Node, kind: ts.SyntaxKind): boolean {
  if (!compiler.canHaveModifiers(node)) {
    return false;
  }
  const modifiers = compiler.getModifiers(node);
  return modifiers?.some((modifier) => modifier.kind === kind) ?? false;
}

function hasExportOrDefaultModifier(compiler: TsModule, node: ts.Node): boolean {
  return (
    hasModifier(compiler, node, compiler.SyntaxKind.ExportKeyword) ||
    hasModifier(compiler, node, compiler.SyntaxKind.DefaultKeyword)
  );
}

function bindingNames(compiler: TsModule, name: ts.BindingName): ts.Identifier[] {
  if (compiler.isIdentifier(name)) {
    return [name];
  }
  const names: ts.Identifier[] = [];
  const visit = (node: ts.Node): void => {
    if (compiler.isIdentifier(node)) {
      names.push(node);
      return;
    }
    compiler.forEachChild(node, visit);
  };
  visit(name);
  return names;
}

function isStringLiteralLike(
  compiler: TsModule,
  node: ts.Node,
): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral {
  return compiler.isStringLiteral(node) || compiler.isNoSubstitutionTemplateLiteral(node);
}

function lineOfNode(node: ts.Node): number {
  const sourceFile = node.getSourceFile();
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function findModuleSpecifiers(compiler: TsModule, sourceFile: ts.SourceFile): string[] {
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (compiler.isImportDeclaration(node) || compiler.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      compiler.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
      return;
    }
    if (
      compiler.isImportEqualsDeclaration(node) &&
      compiler.isExternalModuleReference(node.moduleReference) &&
      node.moduleReference.expression !== undefined &&
      compiler.isStringLiteral(node.moduleReference.expression)
    ) {
      specifiers.push(node.moduleReference.expression.text);
    }
    compiler.forEachChild(node, visit);
  };
  visit(sourceFile);
  return specifiers;
}

async function analyzeWorkspace(
  input: WorkspaceAnalysisInput,
  result: WorkspaceAnalysis,
): Promise<WorkspaceAnalysisOutcome> {
  const { compiler, rootAbs, workspace, graph, groups, adapter } = input;
  const workspaceDir = relativeWorkspaceDir(rootAbs, workspace);
  const planOptions: Parameters<typeof collectWorkspaceAdapterPlan>[2] = {
    workspacePaths: graph.workspaces.map((item) => item.path),
  };
  if (adapter !== undefined) {
    planOptions.adapter = adapter;
  }
  const plan: WorkspaceAdapterPlan = await collectWorkspaceAdapterPlan(
    rootAbs,
    workspace,
    planOptions,
  );
  const entryPoints = plan.entryPoints
    .filter((relativePath) => {
      const absolutePath = path.resolve(rootAbs, relativePath);
      try {
        return fs.statSync(absolutePath).isFile();
      } catch {
        return false;
      }
    })
    .sort(compareText);

  if (entryPoints.length === 0) {
    return { programCreated: false, result };
  }

  const groupsByPackage = new Map<string, MatchGroup[]>();
  for (const group of groups) {
    const list = groupsByPackage.get(group.packageName);
    if (list === undefined) {
      groupsByPackage.set(group.packageName, [group]);
    } else {
      list.push(group);
    }
  }
  const vulnerablePackages = new Set(groupsByPackage.keys());
  if (vulnerablePackages.size === 0) {
    return { programCreated: false, result };
  }

  const compilerOptions = buildCompilerOptions(compiler, workspaceDir);
  const rootNames = entryPoints.map((relativePath) => path.resolve(rootAbs, relativePath));
  const program = compiler.createProgram({
    rootNames,
    options: compilerOptions,
  });
  const checker = program.getTypeChecker();

  const packageFileToPackage = new Map<string, string>();
  const packageDirPrefixToPackage = new Map<string, string>();
  const registerPackageFile = (filePath: string, packageName: string): void => {
    const absolutePath = normalizeAbsolute(filePath);
    packageFileToPackage.set(absolutePath, packageName);
    const base = path.basename(absolutePath).toLowerCase();
    if (/^index\.(?:d\.)?[cm]?[jt]sx?$/.test(base)) {
      const prefix = `${path.dirname(absolutePath)}${path.sep}`;
      if (!packageDirPrefixToPackage.has(prefix)) {
        packageDirPrefixToPackage.set(prefix, packageName);
      }
    }
  };

  for (const sourceFile of program.getSourceFiles()) {
    if (sourceFile.isDeclarationFile) {
      continue;
    }
    for (const specifier of findModuleSpecifiers(compiler, sourceFile)) {
      const packageName = packageNameFromSpecifier(specifier);
      if (packageName === undefined || !vulnerablePackages.has(packageName)) {
        continue;
      }
      const resolved = compiler.resolveModuleName(
        specifier,
        sourceFile.fileName,
        compilerOptions,
        compiler.sys,
      );
      const resolvedFile = resolved.resolvedModule?.resolvedFileName;
      if (resolvedFile !== undefined && !resolvedFile.includes("/node_modules/")) {
        registerPackageFile(resolvedFile, packageName);
      }
    }
  }
  for (const packageName of [...vulnerablePackages].sort(compareText)) {
    const resolved = compiler.resolveModuleName(
      packageName,
      path.join(workspaceDir, "package.json"),
      compilerOptions,
      compiler.sys,
    );
    const resolvedFile = resolved.resolvedModule?.resolvedFileName;
    if (resolvedFile !== undefined && !resolvedFile.includes("/node_modules/")) {
      registerPackageFile(resolvedFile, packageName);
    }
  }

  const directoryPrefixes = [...packageDirPrefixToPackage.entries()].sort(
    (left, right) => right[0].length - left[0].length,
  );
  const packageForDeclaration = (declaration: ts.Declaration): string | undefined => {
    const filePath = normalizeAbsolute(declaration.getSourceFile().fileName);
    const mapped = packageFileToPackage.get(filePath);
    if (mapped !== undefined) {
      return mapped;
    }
    for (const [prefix, packageName] of directoryPrefixes) {
      if (filePath.startsWith(prefix)) {
        return packageName;
      }
    }
    const posix = filePath.split(path.sep).join("/");
    const pattern = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//g;
    let lastPackage: string | undefined;
    for (const match of posix.matchAll(pattern)) {
      const candidate = match[1];
      if (candidate !== undefined && vulnerablePackages.has(candidate)) {
        lastPackage = candidate;
      }
    }
    return lastPackage;
  };

  const fileInfoCache = new Map<string, FileInfo>();
  const getFileInfo = (sourceFile: ts.SourceFile): FileInfo => {
    const key = normalizeAbsolute(sourceFile.fileName);
    const cached = fileInfoCache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const rel = toRepoRelativePath(rootAbs, sourceFile.fileName);
    const boundary = classifyWorkspaceBoundary(plan, rel, sourceFile.text);
    const info: FileInfo = { rel, boundary };
    fileInfoCache.set(key, info);
    return info;
  };

  const fileBindingsCache = new Map<string, FileBindings>();
  const getFileBindings = (sourceFile: ts.SourceFile): FileBindings => {
    const key = normalizeAbsolute(sourceFile.fileName);
    const cached = fileBindingsCache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const bindings: FileBindings = {
      packageBindings: new Map(),
      importedPackages: new Set(),
    };
    fileBindingsCache.set(key, bindings);
    if (sourceFile.isDeclarationFile) {
      return bindings;
    }
    const addBinding = (name: ts.Node | undefined, packageName: string): void => {
      if (name === undefined) {
        return;
      }
      const symbol = checker.getSymbolAtLocation(name);
      if (symbol === undefined) {
        return;
      }
      let packages = bindings.packageBindings.get(symbol);
      if (packages === undefined) {
        packages = new Set();
        bindings.packageBindings.set(symbol, packages);
      }
      packages.add(packageName);
    };
    for (const statement of sourceFile.statements) {
      if (compiler.isImportDeclaration(statement)) {
        if (!compiler.isStringLiteral(statement.moduleSpecifier)) {
          continue;
        }
        const packageName = packageNameFromSpecifier(statement.moduleSpecifier.text);
        if (packageName === undefined || !vulnerablePackages.has(packageName)) {
          continue;
        }
        bindings.importedPackages.add(packageName);
        const clause = statement.importClause;
        if (clause === undefined || clause.isTypeOnly) {
          continue;
        }
        if (clause.name !== undefined) {
          addBinding(clause.name, packageName);
        }
        const namedBindings = clause.namedBindings;
        if (namedBindings !== undefined) {
          if (compiler.isNamespaceImport(namedBindings)) {
            addBinding(namedBindings.name, packageName);
          } else {
            for (const element of namedBindings.elements) {
              if (!element.isTypeOnly) {
                addBinding(element.name, packageName);
              }
            }
          }
        }
        continue;
      }
      if (
        compiler.isImportEqualsDeclaration(statement) &&
        compiler.isExternalModuleReference(statement.moduleReference) &&
        statement.moduleReference.expression !== undefined &&
        compiler.isStringLiteral(statement.moduleReference.expression)
      ) {
        const packageName = packageNameFromSpecifier(statement.moduleReference.expression.text);
        if (packageName !== undefined && vulnerablePackages.has(packageName)) {
          bindings.importedPackages.add(packageName);
          if (!statement.isTypeOnly) {
            addBinding(statement.name, packageName);
          }
        }
      }
    }
    return bindings;
  };

  const derivedPackages = new Map<ts.Symbol, Set<string>>();
  const visitedFunctions = new Set<string>();
  const activeInlineFunctions = new Set<string>();

  const noteFileAccess = (sourceFile: ts.SourceFile): void => {
    const info = getFileInfo(sourceFile);
    const bindings = getFileBindings(sourceFile);
    for (const packageName of bindings.importedPackages) {
      let files = result.importedFiles.get(packageName);
      if (files === undefined) {
        files = new Set();
        result.importedFiles.set(packageName, files);
      }
      files.add(info.rel);
    }
  };

  const isRequireWithLiteral = (expression: ts.CallExpression): ts.StringLiteral | undefined => {
    if (!compiler.isIdentifier(expression.expression) || expression.expression.text !== "require") {
      return undefined;
    }
    const argument = expression.arguments[0];
    if (argument === undefined || expression.arguments.length !== 1) {
      return undefined;
    }
    return compiler.isStringLiteral(argument) ? argument : undefined;
  };

  const packagesFromExpressionInternal = (
    expression: ts.Expression,
    sourceFile: ts.SourceFile,
    depth: number,
  ): Set<string> => {
    const packages = new Set<string>();
    if (depth > 24) {
      return packages;
    }
    const node = unwrapExpression(compiler, expression);
    if (compiler.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node);
      if (symbol !== undefined) {
        addPackages(packages, getFileBindings(sourceFile).packageBindings.get(symbol));
        addPackages(packages, derivedPackages.get(symbol));
      }
      return packages;
    }
    if (compiler.isPropertyAccessExpression(node) || compiler.isElementAccessExpression(node)) {
      return packagesFromExpressionInternal(node.expression, sourceFile, depth + 1);
    }
    if (compiler.isCallExpression(node)) {
      const literal = isRequireWithLiteral(node);
      if (literal !== undefined) {
        const packageName = packageNameFromSpecifier(literal.text);
        if (packageName !== undefined && vulnerablePackages.has(packageName)) {
          packages.add(packageName);
        }
      }
      return packages;
    }
    if (compiler.isConditionalExpression(node)) {
      addPackages(packages, packagesFromExpressionInternal(node.whenTrue, sourceFile, depth + 1));
      addPackages(packages, packagesFromExpressionInternal(node.whenFalse, sourceFile, depth + 1));
      return packages;
    }
    if (compiler.isBinaryExpression(node)) {
      addPackages(packages, packagesFromExpressionInternal(node.left, sourceFile, depth + 1));
      addPackages(packages, packagesFromExpressionInternal(node.right, sourceFile, depth + 1));
      return packages;
    }
    return packages;
  };

  const packagesFromExpression = (
    expression: ts.Expression,
    sourceFile: ts.SourceFile,
  ): Set<string> => packagesFromExpressionInternal(expression, sourceFile, 0);

  const symbolChain = (symbol: ts.Symbol): ts.Symbol[] => {
    const chain: ts.Symbol[] = [symbol];
    let current = symbol;
    for (let depth = 0; depth < 8; depth += 1) {
      if ((current.flags & compiler.SymbolFlags.Alias) === 0) {
        break;
      }
      let next: ts.Symbol;
      try {
        next = checker.getAliasedSymbol(current);
      } catch {
        break;
      }
      if (next === current || next.name === "unknown" || chain.includes(next)) {
        break;
      }
      chain.push(next);
      current = next;
    }
    return chain;
  };

  const declarationsForSymbols = (symbols: readonly ts.Symbol[]): ts.Declaration[] => {
    const seen = new Set<string>();
    const declarations: ts.Declaration[] = [];
    for (const symbol of symbols) {
      for (const declaration of symbol.getDeclarations() ?? []) {
        const key = declarationKey(declaration);
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        declarations.push(declaration);
      }
    }
    return declarations.sort((left, right) => {
      const fileCompare = compareText(
        toRepoRelativePath(rootAbs, left.getSourceFile().fileName),
        toRepoRelativePath(rootAbs, right.getSourceFile().fileName),
      );
      return fileCompare !== 0 ? fileCompare : lineOfNode(left) - lineOfNode(right);
    });
  };

  const symbolNames = (symbols: readonly ts.Symbol[], callee: ts.Expression): string[] => {
    const names: string[] = [];
    const add = (value: string | undefined): void => {
      if (
        value !== undefined &&
        value.length > 0 &&
        value !== "unknown" &&
        !names.includes(value)
      ) {
        names.push(value);
      }
    };
    for (const symbol of symbols) {
      add(symbol.getName());
    }
    if (compiler.isPropertyAccessExpression(callee) || compiler.isElementAccessExpression(callee)) {
      if (compiler.isPropertyAccessExpression(callee)) {
        add(callee.name.text);
      }
    }
    return names;
  };

  const callsiteEntry = (
    context: FrameContext,
    node: ts.Node,
    symbolLabel: string,
  ): CallChainEntry => ({
    file: context.currentFileInfo.rel,
    line: lineOfNode(node),
    symbol: sanitizeSymbolText(symbolLabel),
  });

  const recordHit = (
    context: FrameContext,
    callNode: ts.Node,
    callLabel: string,
    packageName: string,
    matchedSymbol: string,
    declaration: ts.Declaration,
  ): void => {
    const declarationSource = declaration.getSourceFile();
    const declarationFile = getFileInfo(declarationSource).rel;
    const chain: CallChainEntry[] = [
      ...context.callPath,
      callsiteEntry(context, callNode, callLabel),
      {
        file: declarationFile,
        line: lineOfNode(declaration),
        symbol: matchedSymbol,
      },
    ];
    const groupsForPackage = groupsByPackage.get(packageName) ?? [];
    for (const group of groupsForPackage) {
      if (!group.symbols.includes(matchedSymbol)) {
        continue;
      }
      result.hits.push({
        groupKey: group.key,
        calledSymbol: matchedSymbol,
        entryPoint: context.entryPoint,
        boundary: context.effectiveBoundary,
        callChain: chain,
      });
    }
  };

  const recordDynamic = (
    context: FrameContext,
    callNode: ts.Node,
    expressionLabel: string,
    packages: ReadonlySet<string>,
  ): void => {
    for (const packageName of [...packages].sort(compareText)) {
      if (!groupsByPackage.has(packageName)) {
        continue;
      }
      result.dynamics.push({
        workspace: workspace.name,
        packageName,
        entryPoint: context.entryPoint,
        boundary: context.effectiveBoundary,
        callChain: [...context.callPath, callsiteEntry(context, callNode, expressionLabel)],
        file: context.currentFileInfo.rel,
        line: lineOfNode(callNode),
        expression: sanitizeSymbolText(expressionLabel),
      });
    }
  };

  const recordBarrier = (
    context: FrameContext,
    node: ts.Node,
    label: string,
    kind: string,
  ): void => {
    result.barriers.push({
      workspace: workspace.name,
      entryPoint: context.entryPoint,
      boundary: context.effectiveBoundary,
      callChain: [...context.callPath, callsiteEntry(context, node, label)],
      file: context.currentFileInfo.rel,
      line: lineOfNode(node),
      kind,
    });
  };

  const recordDynamicPackageLoad = (
    context: FrameContext,
    callNode: ts.Node,
    expressionLabel: string,
    packageName: string,
  ): void => {
    if (!groupsByPackage.has(packageName)) {
      return;
    }
    result.dynamics.push({
      workspace: workspace.name,
      packageName,
      entryPoint: context.entryPoint,
      boundary: context.effectiveBoundary,
      callChain: [...context.callPath, callsiteEntry(context, callNode, expressionLabel)],
      file: context.currentFileInfo.rel,
      line: lineOfNode(callNode),
      expression: sanitizeSymbolText(expressionLabel),
    });
  };

  const childBoundaryForFile = (
    parentBoundary: CodeBoundary,
    childSource: ts.SourceFile,
  ): CodeBoundary => mergeBoundary(getFileInfo(childSource).boundary, parentBoundary);

  const traverseCallableDeclarations = (
    callNode: ts.Node,
    context: FrameContext,
    callLabel: string,
    declarations: readonly ts.Declaration[],
  ): void => {
    for (const declaration of declarations) {
      const sourceFile = declaration.getSourceFile();
      if (sourceFile.isDeclarationFile) {
        continue;
      }
      const body = functionBodyFromDeclaration(compiler, declaration);
      if (body === undefined) {
        continue;
      }
      const key = declarationKey(declaration);
      const boundary = childBoundaryForFile(context.effectiveBoundary, sourceFile);
      const visitKey = `${key}\u0000${boundary}`;
      if (visitedFunctions.has(visitKey)) {
        continue;
      }
      visitedFunctions.add(visitKey);
      const info = getFileInfo(sourceFile);
      const nextContext: FrameContext = {
        entryPoint: context.entryPoint,
        currentFile: sourceFile,
        currentFileInfo: info,
        effectiveBoundary: boundary,
        callPath: [...context.callPath, callsiteEntry(context, callNode, callLabel)],
      };
      noteFileAccess(sourceFile);
      scanNode(body, nextContext);
    }
  };

  const matchingPackageDeclarations = (
    declarations: readonly ts.Declaration[],
  ): Array<{ declaration: ts.Declaration; packageName: string }> => {
    const resultList: Array<{ declaration: ts.Declaration; packageName: string }> = [];
    for (const declaration of declarations) {
      const packageName = packageForDeclaration(declaration);
      if (packageName !== undefined) {
        resultList.push({ declaration, packageName });
      }
    }
    return resultList;
  };

  const handleResolvedNode = (
    node: ts.Node,
    callee: ts.Expression,
    context: FrameContext,
    fallbackLabel: string,
  ): void => {
    let symbol = checker.getSymbolAtLocation(callee);
    if (symbol === undefined && compiler.isPropertyAccessExpression(callee)) {
      symbol = checker.getSymbolAtLocation(callee.name);
    }
    const chain = symbol === undefined ? [] : symbolChain(symbol);
    const declarations = declarationsForSymbols(chain);
    const names = symbolNames(chain, callee);
    const label = names[0] ?? fallbackLabel;
    const packageDeclarations = matchingPackageDeclarations(declarations);

    const hitPackages = new Set<string>();
    for (const item of packageDeclarations) {
      const groups = groupsByPackage.get(item.packageName) ?? [];
      for (const group of groups) {
        const matchedSymbol = names.find((name) => group.symbols.includes(name));
        if (matchedSymbol !== undefined) {
          hitPackages.add(item.packageName);
          recordHit(context, node, label, item.packageName, matchedSymbol, item.declaration);
          break;
        }
      }
    }

    const declarationsToTraverse = declarations.filter((declaration) => {
      const packageName = packageForDeclaration(declaration);
      if (packageName !== undefined && hitPackages.has(packageName)) {
        return false;
      }
      return true;
    });
    traverseCallableDeclarations(node, context, label, declarationsToTraverse);
  };

  const dynamicDispatchPackagesForCall = (
    call: ts.CallExpression,
    context: FrameContext,
  ): Set<string> => {
    const packages = new Set<string>();
    const callee = call.expression;
    if (compiler.isElementAccessExpression(callee)) {
      addPackages(packages, packagesFromExpression(callee.expression, context.currentFile));
      return packages;
    }
    if (compiler.isIdentifier(callee)) {
      const symbol = checker.getSymbolAtLocation(callee);
      if (symbol !== undefined) {
        addPackages(packages, derivedPackages.get(symbol));
      }
      return packages;
    }
    if (compiler.isPropertyAccessExpression(callee)) {
      const symbol =
        checker.getSymbolAtLocation(callee) ?? checker.getSymbolAtLocation(callee.name);
      if (symbol === undefined) {
        addPackages(packages, packagesFromExpression(callee.expression, context.currentFile));
      }
    }
    return packages;
  };

  const handleCall = (call: ts.CallExpression, context: FrameContext): void => {
    const callee = call.expression;
    const calleeText = sanitizeSymbolText(callee.getText(context.currentFile));

    if (callee.kind === compiler.SyntaxKind.ImportKeyword) {
      const argument = call.arguments[0];
      if (argument !== undefined && isStringLiteralLike(compiler, argument)) {
        const packageName = packageNameFromSpecifier(argument.text);
        if (packageName !== undefined && vulnerablePackages.has(packageName)) {
          recordDynamicPackageLoad(
            context,
            call,
            `import(${JSON.stringify(argument.text)})`,
            packageName,
          );
        }
      } else {
        recordBarrier(context, call, calleeText, "dynamic import()");
      }
    } else if (compiler.isIdentifier(callee) && callee.text === "require") {
      const argument = call.arguments[0];
      if (argument !== undefined && isStringLiteralLike(compiler, argument)) {
        const packageName = packageNameFromSpecifier(argument.text);
        if (packageName !== undefined && vulnerablePackages.has(packageName)) {
          let files = result.importedFiles.get(packageName);
          if (files === undefined) {
            files = new Set();
            result.importedFiles.set(packageName, files);
          }
          files.add(context.currentFileInfo.rel);
          recordDynamicPackageLoad(
            context,
            call,
            `require(${JSON.stringify(argument.text)})`,
            packageName,
          );
        }
      } else {
        recordBarrier(context, call, calleeText, "dynamic require()");
      }
    } else if (compiler.isIdentifier(callee) && callee.text === "eval") {
      recordBarrier(context, call, calleeText, "eval()");
    }

    handleResolvedNode(call, callee, context, calleeText);

    const dynamicPackages = dynamicDispatchPackagesForCall(call, context);
    if (dynamicPackages.size > 0) {
      recordDynamic(context, call, calleeText, dynamicPackages);
    }

    compiler.forEachChild(call, (child) => visit(child, context));
  };

  const handleNewExpression = (expression: ts.NewExpression, context: FrameContext): void => {
    const callee = expression.expression;
    const calleeText = sanitizeSymbolText(callee.getText(context.currentFile));
    if (compiler.isIdentifier(callee) && callee.text === "Function") {
      recordBarrier(context, expression, calleeText, "new Function()");
    }
    handleResolvedNode(expression, callee, context, calleeText);
    compiler.forEachChild(expression, (child) => visit(child, context));
  };

  const visitJsxAttributes = (attributes: ts.JsxAttributes, context: FrameContext): void => {
    for (const property of attributes.properties) {
      if (compiler.isJsxSpreadAttribute(property)) {
        visit(property.expression, context);
        continue;
      }
      const initializer = property.initializer;
      if (initializer === undefined) {
        continue;
      }
      if (compiler.isJsxExpression(initializer)) {
        if (initializer.expression !== undefined) {
          visit(initializer.expression, context);
        }
      } else {
        visit(initializer, context);
      }
    }
  };

  const handleJsxElement = (
    node: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
    context: FrameContext,
  ): void => {
    const tagName = node.tagName;
    const tagText = sanitizeSymbolText(tagName.getText(context.currentFile));
    if (compiler.isIdentifier(tagName) || compiler.isPropertyAccessExpression(tagName)) {
      const firstChar = tagText.charAt(0);
      if (firstChar.length > 0 && firstChar === firstChar.toUpperCase()) {
        let symbol = checker.getSymbolAtLocation(tagName);
        if (symbol === undefined && compiler.isPropertyAccessExpression(tagName)) {
          symbol = checker.getSymbolAtLocation(tagName.name);
        }
        if (symbol !== undefined) {
          const chain = symbolChain(symbol);
          const declarations = declarationsForSymbols(chain);
          const names = symbolNames(chain, tagName);
          const label = names[0] ?? tagText;
          const packageDeclarations = matchingPackageDeclarations(declarations);
          const hitPackages = new Set<string>();
          for (const item of packageDeclarations) {
            const groups = groupsByPackage.get(item.packageName) ?? [];
            for (const group of groups) {
              const matchedSymbol = names.find((name) => group.symbols.includes(name));
              if (matchedSymbol !== undefined) {
                hitPackages.add(item.packageName);
                recordHit(context, node, label, item.packageName, matchedSymbol, item.declaration);
                break;
              }
            }
          }
          const declarationsToTraverse = declarations.filter((declaration) => {
            const packageName = packageForDeclaration(declaration);
            return !(packageName !== undefined && hitPackages.has(packageName));
          });
          traverseCallableDeclarations(node, context, label, declarationsToTraverse);
        }
      }
    }
    visitJsxAttributes(node.attributes, context);
  };

  const scanVariableDeclaration = (
    declaration: ts.VariableDeclaration,
    context: FrameContext,
    asEntry: boolean,
  ): void => {
    const initializer = declaration.initializer;
    if (initializer === undefined) {
      return;
    }
    const functionLike = isFunctionLikeExpression(compiler, initializer);
    if (functionLike) {
      if (!asEntry) {
        return;
      }
      const unwrapped = unwrapExpression(compiler, initializer);
      if (compiler.isArrowFunction(unwrapped) || compiler.isFunctionExpression(unwrapped)) {
        const names = bindingNames(compiler, declaration.name);
        const symbol = checker.getSymbolAtLocation(declaration.name);
        const label =
          symbol?.getName() ??
          names[0]?.text ??
          sanitizeSymbolText(declaration.getText(context.currentFile));
        const info = context.currentFileInfo;
        const key = declarationKey(declaration);
        const visitKey = `${key}\u0000${context.effectiveBoundary}`;
        if (!visitedFunctions.has(visitKey)) {
          visitedFunctions.add(visitKey);
          const nextContext: FrameContext = {
            ...context,
            callPath: [
              ...context.callPath,
              {
                file: info.rel,
                line: lineOfNode(declaration),
                symbol: sanitizeSymbolText(label),
              },
            ],
          };
          scanNode(unwrapped.body, nextContext);
        }
      }
      return;
    }

    const packages = packagesFromExpression(initializer, context.currentFile);
    if (packages.size > 0) {
      for (const name of bindingNames(compiler, declaration.name)) {
        const symbol = checker.getSymbolAtLocation(name);
        if (symbol === undefined) {
          continue;
        }
        const existing = derivedPackages.get(symbol);
        if (existing === undefined) {
          derivedPackages.set(symbol, new Set(packages));
        } else {
          for (const packageName of packages) {
            existing.add(packageName);
          }
        }
      }
      if (compiler.isCallExpression(initializer)) {
        const literal = isRequireWithLiteral(initializer);
        if (literal !== undefined) {
          for (const packageName of packages) {
            let files = result.importedFiles.get(packageName);
            if (files === undefined) {
              files = new Set();
              result.importedFiles.set(packageName, files);
            }
            files.add(context.currentFileInfo.rel);
          }
        }
      }
    }
    visit(initializer, context);
  };

  const visit = (node: ts.Node, context: FrameContext): void => {
    if (
      compiler.isImportDeclaration(node) ||
      compiler.isImportEqualsDeclaration(node) ||
      compiler.isExportDeclaration(node) ||
      compiler.isFunctionDeclaration(node) ||
      compiler.isClassDeclaration(node) ||
      compiler.isMethodDeclaration(node) ||
      compiler.isInterfaceDeclaration(node) ||
      compiler.isTypeAliasDeclaration(node)
    ) {
      return;
    }
    if (compiler.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        scanVariableDeclaration(declaration, context, false);
      }
      return;
    }
    if (compiler.isVariableDeclaration(node)) {
      scanVariableDeclaration(node, context, false);
      return;
    }
    if (compiler.isCallExpression(node)) {
      handleCall(node, context);
      return;
    }
    if (compiler.isNewExpression(node)) {
      handleNewExpression(node, context);
      return;
    }
    if (compiler.isJsxOpeningElement(node) || compiler.isJsxSelfClosingElement(node)) {
      handleJsxElement(node, context);
      return;
    }
    if (compiler.isJsxClosingElement(node)) {
      return;
    }
    if (compiler.isArrowFunction(node) || compiler.isFunctionExpression(node)) {
      const sourceFile = node.getSourceFile();
      const key = `${normalizeAbsolute(sourceFile.fileName)}:${node.getStart(sourceFile)}`;
      if (!activeInlineFunctions.has(key)) {
        activeInlineFunctions.add(key);
        try {
          scanNode(node.body, context);
        } finally {
          activeInlineFunctions.delete(key);
        }
      }
      return;
    }
    if (compiler.isClassExpression(node)) {
      return;
    }
    compiler.forEachChild(node, (child) => visit(child, context));
  };

  const scanNode = (node: ts.Node, context: FrameContext): void => {
    if (compiler.isBlock(node)) {
      for (const statement of node.statements) {
        visit(statement, context);
      }
      return;
    }
    visit(node, context);
  };

  const scanEntryPoint = (entryPoint: string): void => {
    const absolutePath = path.resolve(rootAbs, entryPoint);
    const sourceFile = program.getSourceFile(absolutePath);
    if (sourceFile === undefined) {
      return;
    }
    noteFileAccess(sourceFile);
    const info = getFileInfo(sourceFile);
    const context: FrameContext = {
      entryPoint,
      currentFile: sourceFile,
      currentFileInfo: info,
      effectiveBoundary: info.boundary,
      callPath: [],
    };
    for (const statement of sourceFile.statements) {
      if (
        compiler.isImportDeclaration(statement) ||
        compiler.isImportEqualsDeclaration(statement) ||
        compiler.isExportDeclaration(statement)
      ) {
        continue;
      }
      if (compiler.isFunctionDeclaration(statement)) {
        if (hasExportOrDefaultModifier(compiler, statement) && statement.body !== undefined) {
          const key = declarationKey(statement);
          const visitKey = `${key}\u0000${context.effectiveBoundary}`;
          if (!visitedFunctions.has(visitKey)) {
            visitedFunctions.add(visitKey);
            scanNode(statement.body, context);
          }
        }
        continue;
      }
      if (compiler.isClassDeclaration(statement)) {
        if (hasExportOrDefaultModifier(compiler, statement)) {
          for (const member of statement.members) {
            if (
              compiler.isMethodDeclaration(member) ||
              compiler.isConstructorDeclaration(member) ||
              compiler.isGetAccessorDeclaration(member) ||
              compiler.isSetAccessorDeclaration(member)
            ) {
              if (member.body !== undefined) {
                const key = declarationKey(member);
                const visitKey = `${key}\u0000${context.effectiveBoundary}`;
                if (!visitedFunctions.has(visitKey)) {
                  visitedFunctions.add(visitKey);
                  scanNode(member.body, context);
                }
              }
            }
          }
        }
        continue;
      }
      if (compiler.isVariableStatement(statement)) {
        const exported = hasExportOrDefaultModifier(compiler, statement);
        for (const declaration of statement.declarationList.declarations) {
          scanVariableDeclaration(declaration, context, exported);
        }
        continue;
      }
      if (compiler.isExportAssignment(statement)) {
        if (!statement.isExportEquals && isFunctionLikeExpression(compiler, statement.expression)) {
          visit(statement.expression, context);
        } else {
          visit(statement.expression, context);
        }
        continue;
      }
      visit(statement, context);
    }
  };

  for (const entryPoint of entryPoints) {
    scanEntryPoint(entryPoint);
  }

  return { programCreated: true, result };
}

function buildProof(
  group: MatchGroup,
  workspaceResults: ReadonlyMap<string, WorkspaceAnalysis>,
): ReachabilityProof {
  const hits: InternalHit[] = [];
  const dynamics: InternalDynamic[] = [];
  const barriers: InternalBarrier[] = [];
  const importedFiles = new Set<string>();

  for (const workspaceName of [...group.workspaces].sort(compareText)) {
    const analysis = workspaceResults.get(workspaceName);
    if (analysis === undefined) {
      continue;
    }
    hits.push(...analysis.hits.filter((hit) => hit.groupKey === group.key));
    dynamics.push(...analysis.dynamics.filter((entry) => entry.packageName === group.packageName));
    barriers.push(...analysis.barriers);
    const files = analysis.importedFiles.get(group.packageName);
    if (files !== undefined) {
      for (const file of files) {
        importedFiles.add(file);
      }
    }
  }

  const symbols = [...group.symbols];
  const base = {
    advisoryId: group.advisoryId,
    packageName: group.packageName,
    affectedVersion: group.affectedVersion,
    vulnerableSymbols: symbols,
  };

  if (hits.length > 0) {
    const sorted = [...hits].sort(compareHits);
    const hit = sorted[0];
    if (hit !== undefined) {
      return {
        ...base,
        status: "REACHABLE",
        entryPoint: hit.entryPoint,
        boundary: hit.boundary,
        callChain: hit.callChain,
        reason: `Call path from ${hit.entryPoint} reaches ${hit.calledSymbol} in ${group.packageName}@${group.affectedVersion} (${hit.boundary} boundary).`,
      };
    }
  }

  if (symbols.length === 0) {
    return {
      ...base,
      status: "INDETERMINATE",
      callChain: [],
      reason: `Advisory ${group.advisoryId} provides no affected symbol metadata for ${group.packageName}@${group.affectedVersion}; reachability cannot be proven unreachable.`,
    };
  }

  if (dynamics.length > 0) {
    const sorted = [...dynamics].sort(compareDynamics);
    const dynamic = sorted[0];
    if (dynamic !== undefined) {
      return {
        ...base,
        status: "INDETERMINATE",
        entryPoint: dynamic.entryPoint,
        boundary: dynamic.boundary,
        callChain: dynamic.callChain,
        reason: `Dynamic dispatch via ${dynamic.expression} at ${dynamic.file}:${dynamic.line} prevents static resolution of ${group.packageName}@${group.affectedVersion} affected symbol(s) ${symbols.join(", ")}.`,
      };
    }
  }

  const sortedBarriers = [...barriers].sort(compareBarriers);
  const barrier = sortedBarriers[0];
  if (barrier !== undefined) {
    return {
      ...base,
      status: "INDETERMINATE",
      entryPoint: barrier.entryPoint,
      boundary: barrier.boundary,
      callChain: barrier.callChain,
      reason: `Dynamic ${barrier.kind} at ${barrier.file}:${barrier.line} in reachable code prevents proving ${group.packageName}@${group.affectedVersion} unreachable.`,
    };
  }

  const sortedImports = [...importedFiles].sort(compareText);
  const importFile = sortedImports[0];
  const reason =
    importFile === undefined
      ? `No adapter entry point calls affected symbol(s) ${symbols.join(", ")} in ${group.packageName}@${group.affectedVersion}.`
      : `Package ${group.packageName}@${group.affectedVersion} is imported from ${importFile} but affected symbol(s) ${symbols.join(", ")} are not called from any adapter entry point.`;
  return {
    ...base,
    status: "UNREACHABLE",
    callChain: [],
    reason,
  };
}

/**
 * Builds boundary-aware reachability proofs for vulnerable dependencies found
 * in the local intel cache. A TypeScript program is created lazily and only
 * for workspaces whose dependency graph contains matching advisories.
 */
export async function analyzeReachability(
  rootDir: string,
  graph: DependencyGraph,
  options: ReachabilityOptions,
): Promise<ReachabilityAnalysisResult> {
  const rootAbs = path.resolve(rootDir);
  const matches = matchGraphVulnerabilities(options.cacheDbPath, graph);
  if (matches.length === 0) {
    return { proofs: [], analyzedWorkspaces: [], matchedAdvisories: 0 };
  }

  const groups = buildGroups(matches);
  const workspaceReachability = computeWorkspaceReachability(graph);
  const groupsByWorkspace = new Map<string, MatchGroup[]>();

  for (const group of groups.values()) {
    for (const match of group.matches) {
      for (const workspace of graph.workspaces) {
        const reachable = workspaceReachability.get(workspace.name);
        if (reachable === undefined || !reachable.has(match.nodeId)) {
          continue;
        }
        group.workspaces.add(workspace.name);
        const list = groupsByWorkspace.get(workspace.name);
        if (list === undefined) {
          groupsByWorkspace.set(workspace.name, [group]);
        } else if (!list.includes(group)) {
          list.push(group);
        }
      }
    }
  }

  const compiler = await loadTypeScript();
  const workspaceResults = new Map<string, WorkspaceAnalysis>();
  const analyzedWorkspaces: string[] = [];

  for (const workspace of [...graph.workspaces].sort((left, right) => {
    const byName = compareText(left.name, right.name);
    return byName !== 0 ? byName : compareText(left.path, right.path);
  })) {
    const workspaceGroups = groupsByWorkspace.get(workspace.name);
    if (workspaceGroups === undefined || workspaceGroups.length === 0) {
      continue;
    }
    const workspaceResult = emptyWorkspaceAnalysis();
    const input: WorkspaceAnalysisInput = {
      compiler,
      rootAbs,
      workspace,
      graph,
      groups: workspaceGroups,
    };
    if (options.adapter !== undefined) {
      input.adapter = options.adapter;
    }
    const outcome = await analyzeWorkspace(input, workspaceResult);
    if (outcome.programCreated) {
      analyzedWorkspaces.push(workspace.name);
    }
    workspaceResults.set(workspace.name, outcome.result);
  }

  const proofs = [...groups.values()]
    .map((group) => buildProof(group, workspaceResults))
    .sort(compareProofs);

  return {
    proofs,
    analyzedWorkspaces: [...new Set(analyzedWorkspaces)].sort(compareText),
    matchedAdvisories: new Set(matches.map((match) => match.advisoryId)).size,
  };
}
