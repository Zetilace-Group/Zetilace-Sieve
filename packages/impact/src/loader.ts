import fs from "node:fs";
import path from "node:path";

import { compareText } from "@zetilace/sieve-graph";
import type ts from "typescript";

import { declarationKey, loadTypeScript, type TsModule } from "./program.js";
import { extractPackageTarball } from "./tar.js";
import {
  type ApiCallSignature,
  type ApiSymbol,
  ImpactInputError,
  type LoadSurfaceOptions,
  type PackageApiSurface,
} from "./types.js";

export interface LoadedPackageSurface {
  surface: PackageApiSurface;
  rootAbs: string;
  entryAbs: string;
  entryFilesAbs: string[];
  declarationIndex: Map<string, string[]>;
  cleanup?: () => void;
}

interface ManifestMeta {
  name?: string;
  version?: string;
  types?: string;
  typings?: string;
  main?: string;
  module?: string;
  exports?: unknown;
}

interface ResolvedInput {
  originalInput: string;
  rootAbs: string;
  /** Set when the input itself is a single declaration file. */
  singleFileAbs?: string;
  explicitVersion?: string;
  cleanup?: () => void;
}

interface SurfaceBuildContext {
  compiler: TsModule;
  checker: ts.TypeChecker;
  symbols: Map<string, ApiSymbol>;
  declarationIndex: Map<string, string[]>;
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function existingDeclaration(rootAbs: string, relative: string): string | undefined {
  const cleaned = relative
    .split("?")[0]
    ?.replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "");
  if (cleaned === undefined || cleaned.length === 0 || cleaned.includes("..")) {
    return undefined;
  }
  const resolved = path.resolve(rootAbs, cleaned);
  const rootResolved = path.resolve(rootAbs);
  if (resolved !== rootResolved && !resolved.startsWith(`${rootResolved}${path.sep}`)) {
    return undefined;
  }
  try {
    if (fs.statSync(resolved).isFile()) {
      return resolved;
    }
  } catch {
    // Missing candidate.
  }
  return undefined;
}

function declarationCandidates(value: string): string[] {
  const cleaned = value.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  if (cleaned.length === 0) {
    return [];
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
  candidates.push(`${stem}.d.ts`, `${cleaned}/index.d.ts`, `${cleaned}.d.ts`);
  return [...new Set(candidates)];
}

function findTypesFromExports(value: unknown, depth = 0): string | undefined {
  if (depth > 10) {
    return undefined;
  }
  if (typeof value === "string") {
    return /\.d\.[cm]?ts$/i.test(value) ? value : undefined;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findTypesFromExports(item, depth + 1);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const direct = record["types"];
    if (typeof direct === "string") {
      const found = findTypesFromExports(direct, depth + 1);
      if (found !== undefined) {
        return found;
      }
    }
    for (const key of Object.keys(record).sort(compareText)) {
      if (key === "types") {
        continue;
      }
      const found = findTypesFromExports(record[key], depth + 1);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

function readManifest(rootAbs: string): ManifestMeta | undefined {
  const manifestPath = path.join(rootAbs, "package.json");
  let raw: string;
  try {
    raw = fs.readFileSync(manifestPath, "utf8");
  } catch {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ImpactInputError(
      `Invalid package.json in ${path.basename(rootAbs)}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ImpactInputError(
      `Invalid package.json in ${path.basename(rootAbs)}: expected an object.`,
    );
  }
  const record = parsed as Record<string, unknown>;
  const meta: ManifestMeta = {};
  if (typeof record["name"] === "string" && record["name"].length > 0) {
    meta.name = record["name"];
  }
  if (typeof record["version"] === "string" && record["version"].length > 0) {
    meta.version = record["version"];
  }
  if (typeof record["types"] === "string") {
    meta.types = record["types"];
  }
  if (typeof record["typings"] === "string") {
    meta.typings = record["typings"];
  }
  if (typeof record["main"] === "string") {
    meta.main = record["main"];
  }
  if (typeof record["module"] === "string") {
    meta.module = record["module"];
  }
  if ("exports" in record) {
    meta.exports = record["exports"];
  }
  return meta;
}

function collectDeclarationFiles(rootAbs: string): string[] {
  const files: string[] = [];
  const walk = (directory: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => compareText(left.name, right.name));
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") {
          continue;
        }
        walk(path.join(directory, entry.name));
        continue;
      }
      if (entry.isFile() && /\.d\.[cm]?ts$/i.test(entry.name)) {
        files.push(path.join(directory, entry.name));
        if (files.length > 5000) {
          throw new ImpactInputError(
            `Too many declaration files in ${path.basename(rootAbs)} (limit 5000).`,
          );
        }
      }
    }
  };
  walk(rootAbs);
  return files;
}

function resolveEntryFiles(rootAbs: string, meta: ManifestMeta | undefined): string[] {
  const candidates: string[] = [];
  if (meta?.types !== undefined) {
    candidates.push(
      ...declarationCandidates(meta.types),
      `${meta.types.replace(/^\.\//, "")}/index.d.ts`,
    );
  }
  if (meta?.typings !== undefined) {
    candidates.push(
      ...declarationCandidates(meta.typings),
      `${meta.typings.replace(/^\.\//, "")}/index.d.ts`,
    );
  }
  if (meta?.exports !== undefined) {
    const exportedTypes = findTypesFromExports(meta.exports);
    if (exportedTypes !== undefined) {
      candidates.push(...declarationCandidates(exportedTypes));
    }
  }
  if (meta?.main !== undefined) {
    candidates.push(...declarationCandidates(meta.main));
  }
  if (meta?.module !== undefined) {
    candidates.push(...declarationCandidates(meta.module));
  }
  candidates.push(
    "index.d.ts",
    "index.d.mts",
    "index.d.cts",
    "dist/index.d.ts",
    "types/index.d.ts",
    "lib/index.d.ts",
    "src/index.d.ts",
  );
  for (const candidate of candidates) {
    const found = existingDeclaration(rootAbs, candidate);
    if (found !== undefined) {
      return [found];
    }
  }
  const discovered = collectDeclarationFiles(rootAbs);
  if (discovered.length === 0) {
    throw new ImpactInputError(`No .d.ts declaration files found in ${path.basename(rootAbs)}.`);
  }
  return discovered;
}

function versionFromLabel(label: string): string | undefined {
  const base = path.basename(label.replace(/[\\/]+$/, ""));
  const matches = base.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?/g);
  return matches?.at(-1);
}

function tarballCandidates(packageName: string, version: string): string[] {
  const unscoped = packageName.startsWith("@")
    ? (packageName.split("/")[1] ?? packageName)
    : packageName;
  const normalized = packageName.startsWith("@")
    ? packageName.slice(1).replace("/", "-")
    : packageName;
  const bases = [...new Set([normalized, unscoped])];
  const names: string[] = [];
  for (const base of bases) {
    names.push(`${base}-${version}.tgz`, `${base}-${version}.tar.gz`);
  }
  return names;
}

function resolveOfflineVersion(
  packageName: string,
  version: string,
  searchDirs: readonly string[],
): { rootAbs: string; cleanup?: () => void } | undefined {
  const candidates = tarballCandidates(packageName, version);
  for (const directory of searchDirs) {
    const installedRoot = path.join(directory, "node_modules", ...packageName.split("/"));
    const manifest = readManifest(installedRoot);
    if (manifest?.version === version) {
      return { rootAbs: installedRoot };
    }
    for (const filename of candidates) {
      const tarball = path.join(directory, filename);
      let isFile = false;
      try {
        isFile = fs.statSync(tarball).isFile();
      } catch {
        isFile = false;
      }
      if (isFile) {
        const extracted = extractPackageTarball(tarball);
        return { rootAbs: extracted.rootDir, cleanup: extracted.cleanup };
      }
    }
  }
  return undefined;
}

function resolveInput(
  input: string,
  packageName: string,
  searchDirs: readonly string[],
): ResolvedInput {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new ImpactInputError(
      "Expected a local package directory, .d.ts file, .tgz tarball, or version.",
    );
  }
  const resolved = path.resolve(trimmed);
  if (fs.existsSync(resolved)) {
    let stats: fs.Stats;
    try {
      stats = fs.statSync(resolved);
    } catch (error) {
      throw new ImpactInputError(
        `Unable to read package input ${trimmed}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (stats.isDirectory()) {
      return { originalInput: trimmed, rootAbs: resolved };
    }
    if (stats.isFile()) {
      const lower = resolved.toLowerCase();
      if (lower.endsWith(".tgz") || lower.endsWith(".tar.gz")) {
        const extracted = extractPackageTarball(resolved);
        return {
          originalInput: trimmed,
          rootAbs: extracted.rootDir,
          cleanup: extracted.cleanup,
        };
      }
      if (/\.d\.[cm]?ts$/i.test(resolved)) {
        return {
          originalInput: trimmed,
          rootAbs: path.dirname(resolved),
          singleFileAbs: resolved,
        };
      }
      throw new ImpactInputError(
        `Unsupported package input ${trimmed}: expected a directory, .d.ts file, or .tgz tarball.`,
      );
    }
  }

  const offline = resolveOfflineVersion(packageName, trimmed, searchDirs);
  if (offline !== undefined) {
    return {
      originalInput: trimmed,
      rootAbs: offline.rootAbs,
      explicitVersion: trimmed,
      ...(offline.cleanup !== undefined ? { cleanup: offline.cleanup } : {}),
    };
  }
  throw new ImpactInputError(
    `Unable to resolve ${packageName}@${trimmed} offline. Provide a local package directory, .d.ts file, or .tgz tarball (network fetching is disabled).`,
  );
}

function normalizeTypeText(compiler: TsModule, checker: ts.TypeChecker, node: ts.Node): string {
  return normalizeText(
    checker.typeToString(
      checker.getTypeAtLocation(node),
      node,
      compiler.TypeFormatFlags.NoTruncation,
    ),
  );
}

function callSignatureFromDeclaration(
  compiler: TsModule,
  checker: ts.TypeChecker,
  declaration: ts.SignatureDeclaration,
  kind: "call" | "constructor",
): ApiCallSignature {
  const sourceFile = declaration.getSourceFile();
  const parameters = declaration.parameters.map((parameter) => ({
    name: normalizeText(parameter.name.getText(sourceFile)),
    type:
      parameter.type !== undefined
        ? normalizeText(parameter.type.getText(sourceFile))
        : normalizeTypeText(compiler, checker, parameter),
    optional: parameter.questionToken !== undefined || parameter.initializer !== undefined,
    rest: parameter.dotDotDotToken !== undefined,
  }));
  const declarationWithType = declaration as ts.SignatureDeclaration & {
    type?: ts.TypeNode;
  };
  let returnType: string;
  if (kind === "constructor") {
    returnType = "constructor";
  } else if (declarationWithType.type !== undefined) {
    returnType = normalizeText(declarationWithType.type.getText(sourceFile));
  } else {
    const signature = checker.getSignatureFromDeclaration(declaration);
    returnType =
      signature !== undefined
        ? normalizeText(
            checker.typeToString(
              signature.getReturnType(),
              declaration,
              compiler.TypeFormatFlags.NoTruncation,
            ),
          )
        : "unknown";
  }
  const typeParameters = (declaration.typeParameters ?? []).map((parameter) =>
    normalizeText(parameter.getText(sourceFile)),
  );
  return { parameters, returnType, typeParameters };
}

function callSignatureFromCheckerSignature(
  compiler: TsModule,
  checker: ts.TypeChecker,
  signature: ts.Signature,
  context: ts.Node,
): ApiCallSignature {
  const parameters = signature.getParameters().map((parameter) => {
    const declaration = parameter.valueDeclaration ?? parameter.declarations?.[0];
    const parameterDeclaration =
      declaration !== undefined && compiler.isParameter(declaration) ? declaration : undefined;
    const type = checker.getTypeOfSymbolAtLocation(parameter, context);
    return {
      name: parameter.name,
      type: normalizeText(
        checker.typeToString(type, context, compiler.TypeFormatFlags.NoTruncation),
      ),
      optional:
        (parameter.flags & compiler.SymbolFlags.Optional) !== 0 ||
        parameterDeclaration?.questionToken !== undefined ||
        parameterDeclaration?.initializer !== undefined,
      rest: parameterDeclaration?.dotDotDotToken !== undefined,
    };
  });
  const typeParameters =
    signature
      .getTypeParameters()
      ?.map((parameter) =>
        normalizeText(
          checker.typeToString(parameter, context, compiler.TypeFormatFlags.NoTruncation),
        ),
      ) ?? [];
  const returnType = normalizeText(
    checker.typeToString(signature.getReturnType(), context, compiler.TypeFormatFlags.NoTruncation),
  );
  return { parameters, returnType, typeParameters };
}

function hasModifier(compiler: TsModule, node: ts.Node, kind: ts.SyntaxKind): boolean {
  if (!compiler.canHaveModifiers(node)) {
    return false;
  }
  return compiler.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false;
}

function propertyNameText(
  compiler: TsModule,
  name: ts.PropertyName | undefined,
): string | undefined {
  if (name === undefined) {
    return undefined;
  }
  if (
    compiler.isIdentifier(name) ||
    compiler.isStringLiteral(name) ||
    compiler.isNumericLiteral(name) ||
    compiler.isNoSubstitutionTemplateLiteral(name)
  ) {
    return name.text;
  }
  return undefined;
}

function addDeclarationMapping(
  context: SurfaceBuildContext,
  declaration: ts.Node,
  symbols: readonly string[],
): void {
  const sourceFile = declaration.getSourceFile();
  const key = declarationKey(sourceFile.fileName, declaration.getStart(sourceFile));
  const existing = context.declarationIndex.get(key);
  if (existing === undefined) {
    context.declarationIndex.set(key, [...new Set(symbols)]);
    return;
  }
  const merged = new Set([...existing, ...symbols]);
  context.declarationIndex.set(key, [...merged].sort(compareText));
}

function setSymbol(context: SurfaceBuildContext, symbol: string, descriptor: ApiSymbol): void {
  context.symbols.set(symbol, descriptor);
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

function addClassSymbols(
  context: SurfaceBuildContext,
  exportName: string,
  declarations: readonly ts.ClassDeclaration[],
): void {
  const { compiler, checker } = context;
  const heritage: string[] = [];
  const members = new Map<string, ts.ClassElement[]>();
  let hasConstructor = false;
  const constructors: ts.ConstructorDeclaration[] = [];

  for (const declaration of declarations) {
    addDeclarationMapping(context, declaration, [exportName]);
    const sourceFile = declaration.getSourceFile();
    for (const clause of declaration.heritageClauses ?? []) {
      heritage.push(normalizeText(clause.getText(sourceFile)));
    }
    for (const member of declaration.members) {
      if (compiler.isConstructorDeclaration(member)) {
        hasConstructor = true;
        constructors.push(member);
        addDeclarationMapping(context, member, [exportName]);
        continue;
      }
      if (
        hasModifier(compiler, member, compiler.SyntaxKind.PrivateKeyword) ||
        hasModifier(compiler, member, compiler.SyntaxKind.ProtectedKeyword)
      ) {
        continue;
      }
      if (
        !compiler.isMethodDeclaration(member) &&
        !compiler.isPropertyDeclaration(member) &&
        !compiler.isGetAccessorDeclaration(member) &&
        !compiler.isSetAccessorDeclaration(member)
      ) {
        continue;
      }
      const memberName = propertyNameText(compiler, member.name);
      if (memberName === undefined) {
        continue;
      }
      let list = members.get(memberName);
      if (list === undefined) {
        list = [];
        members.set(memberName, list);
      }
      list.push(member);
    }
  }

  const constructorSignatures: ApiCallSignature[] = hasConstructor
    ? constructors.map((declaration) =>
        callSignatureFromDeclaration(compiler, checker, declaration, "constructor"),
      )
    : [{ parameters: [], returnType: "constructor", typeParameters: [] }];
  setSymbol(context, exportName, {
    kind: "class",
    callSignatures: constructorSignatures,
    shape: `heritage=[${heritage.sort(compareText).join("|")}]`,
  });

  for (const [memberName, memberDeclarations] of [...members.entries()].sort(([left], [right]) =>
    compareText(left, right),
  )) {
    const memberSymbol = `${exportName}.${memberName}`;
    const methodDeclarations = memberDeclarations.filter((member): member is ts.MethodDeclaration =>
      compiler.isMethodDeclaration(member),
    );
    if (methodDeclarations.length > 0) {
      const signatures = methodDeclarations.map((declaration) =>
        callSignatureFromDeclaration(compiler, checker, declaration, "call"),
      );
      const markers = [
        ...new Set(
          methodDeclarations.map((declaration) => {
            const isStatic = hasModifier(compiler, declaration, compiler.SyntaxKind.StaticKeyword);
            const optional = declaration.questionToken !== undefined;
            return `${isStatic ? "static" : "instance"}${optional ? "-optional" : ""}`;
          }),
        ),
      ].sort(compareText);
      setSymbol(context, memberSymbol, {
        kind: "method",
        callSignatures: signatures,
        shape: markers.join("|"),
      });
      for (const declaration of methodDeclarations) {
        addDeclarationMapping(context, declaration, [memberSymbol, exportName]);
      }
      continue;
    }

    if (!memberDeclarations.every((member) => compiler.isPropertyDeclaration(member))) {
      // Accessor declarations are grouped with plain properties.
    }
    const shapes: string[] = [];
    for (const member of memberDeclarations) {
      const sourceFile = member.getSourceFile();
      const isStatic = hasModifier(compiler, member, compiler.SyntaxKind.StaticKeyword);
      const access = isStatic ? "static" : "instance";
      if (compiler.isPropertyDeclaration(member)) {
        const readonly = hasModifier(compiler, member, compiler.SyntaxKind.ReadonlyKeyword);
        const optional = member.questionToken !== undefined;
        const typeText =
          member.type !== undefined
            ? normalizeText(member.type.getText(sourceFile))
            : normalizeTypeText(compiler, checker, member);
        shapes.push(
          `property:${access}:${readonly ? "readonly:" : ""}${optional ? "optional:" : ""}${typeText}`,
        );
      } else if (compiler.isGetAccessorDeclaration(member)) {
        const typeText =
          member.type !== undefined
            ? normalizeText(member.type.getText(sourceFile))
            : normalizeTypeText(compiler, checker, member);
        shapes.push(`get:${access}:${typeText}`);
      } else if (compiler.isSetAccessorDeclaration(member)) {
        const parameter = member.parameters[0];
        const typeText =
          parameter === undefined
            ? "unknown"
            : parameter.type !== undefined
              ? normalizeText(parameter.type.getText(sourceFile))
              : normalizeTypeText(compiler, checker, parameter);
        shapes.push(`set:${access}:${typeText}`);
      }
      addDeclarationMapping(context, member, [memberSymbol, exportName]);
    }
    setSymbol(context, memberSymbol, {
      kind: "property",
      callSignatures: [],
      shape: shapes.sort(compareText).join("|"),
    });
  }
}

function addInterfaceSymbol(
  context: SurfaceBuildContext,
  exportName: string,
  declarations: readonly ts.InterfaceDeclaration[],
): void {
  const shapes: string[] = [];
  for (const declaration of declarations) {
    const sourceFile = declaration.getSourceFile();
    const typeParameters = (declaration.typeParameters ?? []).map((parameter) =>
      normalizeText(parameter.getText(sourceFile)),
    );
    const heritage = (declaration.heritageClauses ?? [])
      .map((clause) => normalizeText(clause.getText(sourceFile)))
      .sort(compareText);
    const members = declaration.members
      .map((member) => normalizeText(member.getText(sourceFile)))
      .sort(compareText);
    shapes.push(
      `typeParams=[${typeParameters.join("|")}] heritage=[${heritage.join("|")}] members=[${members.join("|")}]`,
    );
    addDeclarationMapping(context, declaration, [exportName]);
    for (const member of declaration.members) {
      addDeclarationMapping(context, member, [exportName]);
    }
  }
  setSymbol(context, exportName, {
    kind: "interface",
    callSignatures: [],
    shape: shapes.sort(compareText).join(";"),
  });
}

function addTypeAliasSymbol(
  context: SurfaceBuildContext,
  exportName: string,
  declarations: readonly ts.TypeAliasDeclaration[],
): void {
  const { compiler, checker } = context;
  const shapes: string[] = [];
  for (const declaration of declarations) {
    const sourceFile = declaration.getSourceFile();
    const typeParameters = (declaration.typeParameters ?? []).map((parameter) =>
      normalizeText(parameter.getText(sourceFile)),
    );
    const typeText =
      declaration.type !== undefined
        ? normalizeText(declaration.type.getText(sourceFile))
        : normalizeTypeText(compiler, checker, declaration);
    shapes.push(`typeParams=[${typeParameters.join("|")}] type=${typeText}`);
    addDeclarationMapping(context, declaration, [exportName]);
  }
  setSymbol(context, exportName, {
    kind: "type",
    callSignatures: [],
    shape: shapes.sort(compareText).join(";"),
  });
}

function addEnumSymbol(
  context: SurfaceBuildContext,
  exportName: string,
  declarations: readonly ts.EnumDeclaration[],
): void {
  const { compiler } = context;
  const shapes: string[] = [];
  for (const declaration of declarations) {
    const sourceFile = declaration.getSourceFile();
    const members = declaration.members.map((member) => {
      const name = propertyNameText(compiler, member.name) ?? "unknown";
      const initializer =
        member.initializer !== undefined
          ? `=${normalizeText(member.initializer.getText(sourceFile))}`
          : "";
      return `${name}${initializer}`;
    });
    shapes.push(`members=[${members.join("|")}]`);
    addDeclarationMapping(context, declaration, [exportName]);
    for (const member of declaration.members) {
      addDeclarationMapping(context, member, [exportName]);
    }
  }
  setSymbol(context, exportName, {
    kind: "enum",
    callSignatures: [],
    shape: shapes.sort(compareText).join(";"),
  });
}

function addVariableSymbol(
  context: SurfaceBuildContext,
  exportName: string,
  declarations: readonly ts.VariableDeclaration[],
): void {
  const { compiler, checker } = context;
  const signatures: ApiCallSignature[] = [];
  const shapes: string[] = [];
  for (const declaration of declarations) {
    const sourceFile = declaration.getSourceFile();
    const type = checker.getTypeAtLocation(declaration.name);
    const callSignatures = checker.getSignaturesOfType(type, compiler.SignatureKind.Call);
    if (callSignatures.length > 0) {
      for (const signature of callSignatures) {
        signatures.push(
          callSignatureFromCheckerSignature(compiler, checker, signature, declaration),
        );
      }
    }
    const typeText =
      declaration.type !== undefined
        ? normalizeText(declaration.type.getText(sourceFile))
        : normalizeText(
            checker.typeToString(type, declaration, compiler.TypeFormatFlags.NoTruncation),
          );
    shapes.push(typeText);
    addDeclarationMapping(context, declaration, [exportName]);
  }
  if (signatures.length > 0) {
    setSymbol(context, exportName, {
      kind: "function",
      callSignatures: signatures,
      shape: "",
    });
    return;
  }
  setSymbol(context, exportName, {
    kind: "variable",
    callSignatures: [],
    shape: shapes.sort(compareText).join(";"),
  });
}

function addFunctionSymbol(
  context: SurfaceBuildContext,
  exportName: string,
  declarations: readonly ts.FunctionDeclaration[],
): void {
  const { compiler, checker } = context;
  const signatures = declarations.map((declaration) =>
    callSignatureFromDeclaration(compiler, checker, declaration, "call"),
  );
  for (const declaration of declarations) {
    addDeclarationMapping(context, declaration, [exportName]);
  }
  setSymbol(context, exportName, {
    kind: "function",
    callSignatures: signatures,
    shape: "",
  });
}

function addNamespaceSymbol(
  context: SurfaceBuildContext,
  exportName: string,
  declarations: readonly ts.ModuleDeclaration[],
): void {
  const shapes: string[] = [];
  for (const declaration of declarations) {
    shapes.push(normalizeText(declaration.getText(declaration.getSourceFile())));
    addDeclarationMapping(context, declaration, [exportName]);
    const body = declaration.body;
    if (body !== undefined && context.compiler.isModuleBlock(body)) {
      for (const statement of body.statements) {
        addDeclarationMapping(context, statement, [exportName]);
      }
    }
  }
  setSymbol(context, exportName, {
    kind: "namespace",
    callSignatures: [],
    shape: shapes.sort(compareText).join(";"),
  });
}

function addExportSymbol(
  context: SurfaceBuildContextWithFiles,
  exportName: string,
  symbol: ts.Symbol,
): void {
  const { compiler, checker } = context;
  const resolved = unaliasSymbol(compiler, checker, symbol);
  const declarations = (resolved.declarations ?? []).filter((declaration) =>
    context.allowedFiles.has(path.resolve(declaration.getSourceFile().fileName)),
  );
  if (declarations.length === 0) {
    return;
  }

  const classDeclarations = declarations.filter((declaration) =>
    compiler.isClassDeclaration(declaration),
  );
  if (classDeclarations.length > 0) {
    addClassSymbols(context, exportName, classDeclarations);
    return;
  }
  const functionDeclarations = declarations.filter(
    (declaration): declaration is ts.FunctionDeclaration =>
      compiler.isFunctionDeclaration(declaration),
  );
  if (functionDeclarations.length > 0) {
    addFunctionSymbol(context, exportName, functionDeclarations);
    return;
  }
  const interfaceDeclarations = declarations.filter(
    (declaration): declaration is ts.InterfaceDeclaration =>
      compiler.isInterfaceDeclaration(declaration),
  );
  if (interfaceDeclarations.length > 0) {
    addInterfaceSymbol(context, exportName, interfaceDeclarations);
    return;
  }
  const typeAliasDeclarations = declarations.filter(
    (declaration): declaration is ts.TypeAliasDeclaration =>
      compiler.isTypeAliasDeclaration(declaration),
  );
  if (typeAliasDeclarations.length > 0) {
    addTypeAliasSymbol(context, exportName, typeAliasDeclarations);
    return;
  }
  const enumDeclarations = declarations.filter((declaration): declaration is ts.EnumDeclaration =>
    compiler.isEnumDeclaration(declaration),
  );
  if (enumDeclarations.length > 0) {
    addEnumSymbol(context, exportName, enumDeclarations);
    return;
  }
  const variableDeclarations = declarations.filter(
    (declaration): declaration is ts.VariableDeclaration =>
      compiler.isVariableDeclaration(declaration),
  );
  if (variableDeclarations.length > 0) {
    addVariableSymbol(context, exportName, variableDeclarations);
    return;
  }
  const moduleDeclarations = declarations.filter(
    (declaration): declaration is ts.ModuleDeclaration => compiler.isModuleDeclaration(declaration),
  );
  if (moduleDeclarations.length > 0) {
    addNamespaceSymbol(context, exportName, moduleDeclarations);
    return;
  }
  const exportAssignment = declarations.find((declaration) =>
    compiler.isExportAssignment(declaration),
  );
  if (exportAssignment !== undefined && compiler.isExportAssignment(exportAssignment)) {
    const sourceFile = exportAssignment.getSourceFile();
    setSymbol(context, exportName, {
      kind: "variable",
      callSignatures: [],
      shape: normalizeText(exportAssignment.expression.getText(sourceFile)),
    });
    addDeclarationMapping(context, exportAssignment, [exportName]);
  }
}

interface SurfaceBuildContextWithFiles extends SurfaceBuildContext {
  allowedFiles: Set<string>;
}

function sortSymbols(symbols: ReadonlyMap<string, ApiSymbol>): Record<string, ApiSymbol> {
  const sorted: Record<string, ApiSymbol> = {};
  for (const key of [...symbols.keys()].sort(compareText)) {
    const value = symbols.get(key);
    if (value !== undefined) {
      sorted[key] = value;
    }
  }
  return sorted;
}

function buildSurface(
  compiler: TsModule,
  rootAbs: string,
  entryFilesAbs: readonly string[],
  metadata: { packageName?: string; version: string },
): { surface: PackageApiSurface; declarationIndex: Map<string, string[]> } {
  const program = compiler.createProgram({
    rootNames: [...entryFilesAbs],
    options: {
      target: compiler.ScriptTarget.ES2022,
      module: compiler.ModuleKind.ESNext,
      moduleResolution: compiler.ModuleResolutionKind.Bundler,
      skipLibCheck: true,
      noEmit: true,
      strict: false,
      types: [],
    },
  });
  const checker = program.getTypeChecker();
  const rootResolved = path.resolve(rootAbs);
  const allowedFiles = new Set<string>();
  for (const sourceFile of program.getSourceFiles()) {
    if (sourceFile.isDeclarationFile && !program.isSourceFileDefaultLibrary(sourceFile)) {
      const absolute = path.resolve(sourceFile.fileName);
      const relative = path.relative(rootResolved, absolute);
      if (
        relative.length >= 0 &&
        !relative.startsWith("..") &&
        !path.isAbsolute(relative) &&
        !relative.split(path.sep).includes("node_modules")
      ) {
        allowedFiles.add(absolute);
      }
    }
  }
  for (const entry of entryFilesAbs) {
    const absolute = path.resolve(entry);
    if (fs.existsSync(absolute)) {
      allowedFiles.add(absolute);
    }
  }

  const exportMap = new Map<string, ts.Symbol>();
  for (const entry of [...entryFilesAbs].sort(compareText)) {
    const sourceFile = program.getSourceFile(entry);
    if (sourceFile === undefined) {
      continue;
    }
    const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
    if (moduleSymbol === undefined) {
      continue;
    }
    for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
      if (!exportMap.has(symbol.name)) {
        exportMap.set(symbol.name, symbol);
      }
    }
  }

  const context: SurfaceBuildContextWithFiles = {
    compiler,
    checker,
    symbols: new Map(),
    declarationIndex: new Map(),
    allowedFiles,
  };
  for (const exportName of [...exportMap.keys()].sort(compareText)) {
    const symbol = exportMap.get(exportName);
    if (symbol !== undefined) {
      addExportSymbol(context, exportName, symbol);
    }
  }

  const surface: PackageApiSurface = {
    ...(metadata.packageName !== undefined ? { packageName: metadata.packageName } : {}),
    version: metadata.version,
    symbols: sortSymbols(context.symbols),
  };
  return { surface, declarationIndex: context.declarationIndex };
}

async function loadSurfaceInternal(
  input: string,
  options: LoadSurfaceOptions,
): Promise<LoadedPackageSurface> {
  const packageName = options.packageName ?? "";
  const searchDirs = [
    ...(options.searchDirs ?? []),
    ...(options.repoDir !== undefined ? [options.repoDir] : []),
    process.cwd(),
  ]
    .map((directory) => path.resolve(directory))
    .filter((directory, index, list) => list.indexOf(directory) === index);

  let resolved: ResolvedInput;
  try {
    resolved = resolveInput(input, packageName, searchDirs);
  } catch (error) {
    if (error instanceof ImpactInputError) {
      throw error;
    }
    throw new ImpactInputError(
      `Unable to resolve package input ${input}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  let cleanup = resolved.cleanup;
  try {
    const manifest = readManifest(resolved.rootAbs);
    let entryFiles: string[];
    if (resolved.singleFileAbs !== undefined) {
      entryFiles = [resolved.singleFileAbs];
    } else {
      entryFiles = resolveEntryFiles(resolved.rootAbs, manifest);
    }
    const entryAbs = entryFiles[0];
    if (entryAbs === undefined) {
      throw new ImpactInputError(
        `No declaration entry point found for ${path.basename(resolved.rootAbs)}.`,
      );
    }
    const version =
      manifest?.version ??
      resolved.explicitVersion ??
      versionFromLabel(resolved.originalInput) ??
      "unknown";
    const surfacePackageName = manifest?.name ?? (packageName.length > 0 ? packageName : undefined);
    const compiler = await loadTypeScript();
    const built = buildSurface(
      compiler,
      resolved.rootAbs,
      entryFiles,
      surfacePackageName !== undefined ? { packageName: surfacePackageName, version } : { version },
    );
    const loaded: LoadedPackageSurface = {
      surface: built.surface,
      rootAbs: resolved.rootAbs,
      entryAbs,
      entryFilesAbs: entryFiles,
      declarationIndex: built.declarationIndex,
      ...(cleanup !== undefined ? { cleanup } : {}),
    };
    cleanup = undefined;
    return loaded;
  } catch (error) {
    cleanup?.();
    if (error instanceof ImpactInputError) {
      throw error;
    }
    throw new ImpactInputError(
      `Unable to load package surface from ${input}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Loads and extracts the public `.d.ts` API surface without exposing absolute paths. */
export async function extractPackageApiSurface(
  input: string,
  options: LoadSurfaceOptions = {},
): Promise<PackageApiSurface> {
  const loaded = await loadSurfaceInternal(input, options);
  loaded.cleanup?.();
  return loaded.surface;
}

/** Internal loader used by `analyzeImpact` so mapping can reuse declaration files. */
export async function loadPackageSurfaceInternal(
  input: string,
  options: LoadSurfaceOptions = {},
): Promise<LoadedPackageSurface> {
  return loadSurfaceInternal(input, options);
}
