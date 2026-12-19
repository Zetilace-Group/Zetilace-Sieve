import fs from "node:fs";
import path from "node:path";

import { compareText } from "@zetilace/sieve-graph";
import type ts from "typescript";

import type { LoadedPackageSurface } from "./loader.js";
import {
  buildCompilerOptions,
  declarationKey,
  type TsModule,
  toRepoRelativePath,
} from "./program.js";

export interface UsageLocation {
  file: string;
  line: number;
  column: number;
}

export interface MapAffectedUsagesOptions {
  compiler: TsModule;
  repoAbs: string;
  packageName: string;
  from: LoadedPackageSurface;
  sourceFiles: readonly string[];
}

export interface AffectedUsageMapResult {
  usagesBySymbol: Map<string, UsageLocation[]>;
  scannedSourceFiles: number;
}

function extensionForFile(compiler: TsModule, filePath: string): ts.Extension {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".d.mts")) {
    return compiler.Extension.Dmts;
  }
  if (lower.endsWith(".d.cts")) {
    return compiler.Extension.Dcts;
  }
  if (lower.endsWith(".d.ts")) {
    return compiler.Extension.Dts;
  }
  if (lower.endsWith(".mts")) {
    return compiler.Extension.Mts;
  }
  if (lower.endsWith(".cts")) {
    return compiler.Extension.Cts;
  }
  if (lower.endsWith(".mjs")) {
    return compiler.Extension.Mjs;
  }
  if (lower.endsWith(".cjs")) {
    return compiler.Extension.Cjs;
  }
  if (lower.endsWith(".tsx")) {
    return compiler.Extension.Tsx;
  }
  if (lower.endsWith(".jsx")) {
    return compiler.Extension.Jsx;
  }
  if (lower.endsWith(".js")) {
    return compiler.Extension.Js;
  }
  if (lower.endsWith(".json")) {
    return compiler.Extension.Json;
  }
  return compiler.Extension.Ts;
}

function resolveSubpath(rootAbs: string, subpath: string): string | undefined {
  const cleaned = subpath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  if (cleaned.length === 0 || cleaned.split("/").includes("..")) {
    return undefined;
  }
  const ext = path.posix.extname(cleaned).toLowerCase();
  const stem = ext.length > 0 ? cleaned.slice(0, -ext.length) : cleaned;
  const candidates: string[] = [];
  if (/\.d\.[cm]?ts$/i.test(cleaned)) {
    candidates.push(cleaned);
  }
  if (ext === ".mjs" || ext === ".mts") {
    candidates.push(`${stem}.d.mts`);
  }
  if (ext === ".cjs" || ext === ".cts") {
    candidates.push(`${stem}.d.cts`);
  }
  if (ext.length > 0) {
    candidates.push(`${stem}.d.ts`);
  }
  candidates.push(`${cleaned}.d.ts`, `${cleaned}/index.d.ts`);
  const rootResolved = path.resolve(rootAbs);
  for (const candidate of candidates) {
    const absolute = path.resolve(rootResolved, candidate);
    if (!absolute.startsWith(`${rootResolved}${path.sep}`)) {
      continue;
    }
    try {
      if (fs.statSync(absolute).isFile()) {
        return absolute;
      }
    } catch {
      // Try the next candidate.
    }
  }
  return undefined;
}

function unaliasSymbol(compiler: TsModule, checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  let current = symbol;
  const seen = new Set<ts.Symbol>();
  for (let depth = 0; depth < 16; depth += 1) {
    if (seen.has(current)) {
      break;
    }
    seen.add(current);
    if ((current.flags & compiler.SymbolFlags.Alias) === 0) {
      break;
    }
    let next: ts.Symbol;
    try {
      next = checker.getAliasedSymbol(current);
    } catch {
      break;
    }
    if (next === current || next.name === "unknown" || next.name.length === 0) {
      break;
    }
    current = next;
  }
  return current;
}

/**
 * Maps public API symbol references in repository source to deterministic
 * file/line/column locations using the TypeScript checker. The baseline
 * declaration files supply the resolved module shape so removed symbols still
 * resolve to their original declarations.
 */
export function mapAffectedUsages(options: MapAffectedUsagesOptions): AffectedUsageMapResult {
  const { compiler, repoAbs, packageName, from, sourceFiles } = options;
  const rootNames = [...new Set(sourceFiles.map((file) => path.resolve(file)))].sort(compareText);
  if (rootNames.length === 0) {
    return { usagesBySymbol: new Map(), scannedSourceFiles: 0 };
  }

  const compilerOptions = buildCompilerOptions(compiler, repoAbs);
  const host = compiler.createCompilerHost(compilerOptions);
  host.resolveModuleNameLiterals = (moduleLiterals, containingFile, _redirected, opts) =>
    moduleLiterals.map((literal) => {
      const specifier = literal.text;
      if (specifier === packageName) {
        return {
          resolvedModule: {
            resolvedFileName: from.entryAbs,
            extension: extensionForFile(compiler, from.entryAbs),
            isExternalLibraryImport: true,
          },
        };
      }
      if (specifier.startsWith(`${packageName}/`)) {
        const resolved = resolveSubpath(from.rootAbs, specifier.slice(packageName.length + 1));
        if (resolved !== undefined) {
          return {
            resolvedModule: {
              resolvedFileName: resolved,
              extension: extensionForFile(compiler, resolved),
              isExternalLibraryImport: true,
            },
          };
        }
        return { resolvedModule: undefined };
      }
      return compiler.resolveModuleName(specifier, containingFile, opts, host);
    });

  const program = compiler.createProgram({
    rootNames,
    options: compilerOptions,
    host,
  });
  const checker = program.getTypeChecker();
  const usageMap = new Map<string, Map<string, UsageLocation>>();

  const addUsage = (symbolKey: string, sourceFile: ts.SourceFile, position: number): void => {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(position);
    const file = toRepoRelativePath(repoAbs, sourceFile.fileName);
    const location: UsageLocation = { file, line: line + 1, column: character + 1 };
    let byLocation = usageMap.get(symbolKey);
    if (byLocation === undefined) {
      byLocation = new Map();
      usageMap.set(symbolKey, byLocation);
    }
    const locationKey = `${location.file}:${location.line}:${location.column}`;
    if (!byLocation.has(locationKey)) {
      byLocation.set(locationKey, location);
    }
  };

  const addDeclarationUsage = (
    symbol: ts.Symbol,
    sourceFile: ts.SourceFile,
    position: number,
  ): void => {
    for (const declaration of symbol.declarations ?? []) {
      const declarationSource = declaration.getSourceFile();
      const key = declarationKey(
        declarationSource.fileName,
        declaration.getStart(declarationSource),
      );
      const surfaceSymbols = from.declarationIndex.get(key);
      if (surfaceSymbols === undefined) {
        continue;
      }
      for (const surfaceSymbol of surfaceSymbols) {
        addUsage(surfaceSymbol, sourceFile, position);
      }
    }
  };

  for (const rootName of rootNames) {
    const sourceFile = program.getSourceFile(rootName);
    if (sourceFile === undefined) {
      continue;
    }

    for (const statement of sourceFile.statements) {
      if (
        compiler.isImportDeclaration(statement) &&
        compiler.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === packageName
      ) {
        const clause = statement.importClause;
        if (clause === undefined) {
          continue;
        }
        if (clause.name !== undefined) {
          addUsage("default", sourceFile, clause.name.getStart(sourceFile));
        }
        const namedBindings = clause.namedBindings;
        if (namedBindings !== undefined && compiler.isNamedImports(namedBindings)) {
          for (const element of namedBindings.elements) {
            const imported = element.propertyName ?? element.name;
            addUsage(imported.text, sourceFile, imported.getStart(sourceFile));
          }
        }
        continue;
      }
      if (
        compiler.isExportDeclaration(statement) &&
        statement.moduleSpecifier !== undefined &&
        compiler.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === packageName &&
        statement.exportClause !== undefined &&
        compiler.isNamedExports(statement.exportClause)
      ) {
        for (const element of statement.exportClause.elements) {
          const imported = element.propertyName ?? element.name;
          addUsage(imported.text, sourceFile, imported.getStart(sourceFile));
        }
      }
    }

    const requireNamespaces = new Set<string>();
    const requireLocals = new Map<string, string>();
    const requireBindingNameNodes = new Set<ts.Node>();

    const isRequirePackageCall = (node: ts.CallExpression): boolean => {
      if (!compiler.isIdentifier(node.expression) || node.expression.text !== "require") {
        return false;
      }
      if (node.arguments.length !== 1) {
        return false;
      }
      const argument = node.arguments[0];
      return (
        argument !== undefined &&
        compiler.isStringLiteral(argument) &&
        argument.text === packageName
      );
    };

    const isDeclarationName = (node: ts.Identifier): boolean => {
      const parent = node.parent;
      if (parent === undefined) {
        return false;
      }
      return (
        (compiler.isVariableDeclaration(parent) && parent.name === node) ||
        (compiler.isBindingElement(parent) &&
          (parent.name === node || parent.propertyName === node)) ||
        (compiler.isParameter(parent) && parent.name === node) ||
        (compiler.isFunctionDeclaration(parent) && parent.name === node) ||
        (compiler.isFunctionExpression(parent) && parent.name === node) ||
        (compiler.isClassDeclaration(parent) && parent.name === node) ||
        (compiler.isMethodDeclaration(parent) && parent.name === node) ||
        (compiler.isPropertyDeclaration(parent) && parent.name === node) ||
        (compiler.isPropertyAssignment(parent) && parent.name === node) ||
        (compiler.isInterfaceDeclaration(parent) && parent.name === node) ||
        (compiler.isTypeAliasDeclaration(parent) && parent.name === node) ||
        (compiler.isEnumDeclaration(parent) && parent.name === node) ||
        (compiler.isEnumMember(parent) && parent.name === node)
      );
    };

    const isReferenceIdentifier = (node: ts.Identifier): boolean => {
      const parent = node.parent;
      if (parent === undefined) {
        return true;
      }
      if (compiler.isPropertyAccessExpression(parent) && parent.name === node) {
        return false;
      }
      if (compiler.isPropertyAssignment(parent) && parent.name === node) {
        return false;
      }
      if (compiler.isQualifiedName(parent) && parent.right === node) {
        return false;
      }
      return !isDeclarationName(node);
    };

    const collectRequireBindings = (node: ts.Node): void => {
      if (compiler.isVariableDeclaration(node) && node.initializer !== undefined) {
        const initializer = node.initializer;
        if (compiler.isCallExpression(initializer) && isRequirePackageCall(initializer)) {
          if (compiler.isIdentifier(node.name)) {
            requireNamespaces.add(node.name.text);
            requireBindingNameNodes.add(node.name);
          } else if (compiler.isObjectBindingPattern(node.name)) {
            for (const element of node.name.elements) {
              if (element.dotDotDotToken !== undefined) {
                continue;
              }
              const imported =
                element.propertyName !== undefined &&
                (compiler.isIdentifier(element.propertyName) ||
                  compiler.isStringLiteral(element.propertyName))
                  ? element.propertyName.text
                  : compiler.isIdentifier(element.name)
                    ? element.name.text
                    : undefined;
              if (imported === undefined) {
                continue;
              }
              const importedNode = element.propertyName ?? element.name;
              addUsage(imported, sourceFile, importedNode.getStart(sourceFile));
              requireBindingNameNodes.add(element.name);
              if (element.propertyName !== undefined) {
                requireBindingNameNodes.add(element.propertyName);
              }
              if (compiler.isIdentifier(element.name)) {
                requireLocals.set(element.name.text, imported);
              }
            }
          }
        }
      } else if (
        compiler.isImportEqualsDeclaration(node) &&
        compiler.isExternalModuleReference(node.moduleReference) &&
        node.moduleReference.expression !== undefined &&
        compiler.isStringLiteral(node.moduleReference.expression) &&
        node.moduleReference.expression.text === packageName &&
        compiler.isIdentifier(node.name)
      ) {
        requireNamespaces.add(node.name.text);
        requireBindingNameNodes.add(node.name);
      }
      compiler.forEachChild(node, collectRequireBindings);
    };
    collectRequireBindings(sourceFile);

    const visit = (node: ts.Node): void => {
      if (compiler.isImportDeclaration(node) || compiler.isExportDeclaration(node)) {
        return;
      }

      if (compiler.isPropertyAccessExpression(node)) {
        if (compiler.isIdentifier(node.expression) && requireNamespaces.has(node.expression.text)) {
          if (compiler.isIdentifier(node.name)) {
            addUsage(node.name.text, sourceFile, node.name.getStart(sourceFile));
          }
        } else if (
          compiler.isCallExpression(node.expression) &&
          isRequirePackageCall(node.expression) &&
          compiler.isIdentifier(node.name)
        ) {
          addUsage(node.name.text, sourceFile, node.name.getStart(sourceFile));
        }
      } else if (
        compiler.isElementAccessExpression(node) &&
        compiler.isCallExpression(node.expression) &&
        isRequirePackageCall(node.expression) &&
        node.argumentExpression !== undefined &&
        compiler.isStringLiteral(node.argumentExpression)
      ) {
        addUsage(
          node.argumentExpression.text,
          sourceFile,
          node.argumentExpression.getStart(sourceFile),
        );
      }

      if (compiler.isIdentifier(node)) {
        if (!requireBindingNameNodes.has(node)) {
          const localImported = requireLocals.get(node.text);
          if (localImported !== undefined && isReferenceIdentifier(node)) {
            addUsage(localImported, sourceFile, node.getStart(sourceFile));
          }
        }
        const symbol = checker.getSymbolAtLocation(node);
        if (symbol !== undefined) {
          const resolved = unaliasSymbol(compiler, checker, symbol);
          addDeclarationUsage(resolved, sourceFile, node.getStart(sourceFile));
        }
      }

      compiler.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  const usagesBySymbol = new Map<string, UsageLocation[]>();
  for (const [symbolKey, byLocation] of [...usageMap.entries()].sort(([left], [right]) =>
    compareText(left, right),
  )) {
    const locations = [...byLocation.values()].sort(
      (left, right) =>
        compareText(left.file, right.file) || left.line - right.line || left.column - right.column,
    );
    usagesBySymbol.set(symbolKey, locations);
  }
  return { usagesBySymbol, scannedSourceFiles: rootNames.length };
}
