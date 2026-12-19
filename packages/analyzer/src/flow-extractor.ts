import type { DiagnosticRecord, ImportKind } from "@zetilace/sieve-graph";
import { compareText, sortDiagnostics } from "@zetilace/sieve-graph";

import type { ExtractedReference } from "./ast.js";
import { referenceKey, sortExtractedReferences } from "./ast.js";
import { createLineIndex, positionAt } from "./position.js";
import { errorMessage, isRecord, readField } from "./util.js";

export interface FlowExtractionResult {
  readonly ok: boolean;
  readonly references: ExtractedReference[];
  readonly diagnostics: DiagnosticRecord[];
  readonly hasJsx: boolean;
  readonly error?: string;
}

let babelParserPromise: Promise<typeof import("@babel/parser")> | undefined;

function loadBabelParser(): Promise<typeof import("@babel/parser")> {
  babelParserPromise ??= import("@babel/parser");
  return babelParserPromise;
}

const SKIPPED_AST_KEYS = new Set([
  "loc",
  "start",
  "end",
  "extra",
  "errors",
  "comments",
  "leadingComments",
  "trailingComments",
  "innerComments",
  "tokens",
  "parent",
]);

function nodeStart(node: Record<string, unknown>): number {
  const value = readField(node, "start");
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function identifierName(node: unknown): string | undefined {
  if (!isRecord(node)) {
    return undefined;
  }
  if (readField(node, "type") !== "Identifier") {
    return undefined;
  }
  const name = readField(node, "name");
  return typeof name === "string" ? name : undefined;
}

function staticStringValue(node: unknown): string | undefined {
  if (!isRecord(node)) {
    return undefined;
  }
  const type = readField(node, "type");
  if (type === "StringLiteral" || type === "Literal") {
    const value = readField(node, "value");
    return typeof value === "string" ? value : undefined;
  }
  if (type === "TemplateLiteral") {
    const expressions = readField(node, "expressions");
    if (Array.isArray(expressions) && expressions.length > 0) {
      return undefined;
    }
    const quasis = readField(node, "quasis");
    if (!Array.isArray(quasis) || quasis.length !== 1) {
      return undefined;
    }
    const quasi = quasis[0];
    if (!isRecord(quasi)) {
      return undefined;
    }
    const value = readField(quasi, "value");
    if (!isRecord(value)) {
      return undefined;
    }
    const cooked = readField(value, "cooked");
    if (typeof cooked === "string") {
      return cooked;
    }
    const raw = readField(value, "raw");
    return typeof raw === "string" ? raw : undefined;
  }
  return undefined;
}

function sourceSpecifier(node: Record<string, unknown>): string | undefined {
  const source = readField(node, "source");
  return staticStringValue(source);
}

function sourceOffset(node: Record<string, unknown>): number {
  const source = readField(node, "source");
  return isRecord(source) ? nodeStart(source) : nodeStart(node);
}

function isTypeOnlyExportSpecifier(specifier: unknown): boolean {
  if (!isRecord(specifier)) {
    return false;
  }
  return (
    readField(specifier, "exportKind") === "type" || readField(specifier, "importKind") === "type"
  );
}

/**
 * Extracts imports/requires/dynamic constructs from a Flow file using
 * `@babel/parser`. Loaded lazily only when `oxc-parser` reports a Flow failure.
 */
export async function extractFlowWithBabel(
  sourceText: string,
  filename: string,
): Promise<FlowExtractionResult> {
  let parsed: unknown;
  try {
    const babel = await loadBabelParser();
    parsed = babel.parse(sourceText, {
      sourceType: "unambiguous",
      plugins: ["flow", "jsx"],
      allowReturnOutsideFunction: true,
    });
  } catch (error) {
    return {
      ok: false,
      references: [],
      diagnostics: [],
      hasJsx: false,
      error: errorMessage(error),
    };
  }

  const lineIndex = createLineIndex(sourceText);
  const program = isRecord(parsed) ? readField(parsed, "program") : undefined;
  const references = new Map<string, ExtractedReference>();
  const diagnostics: DiagnosticRecord[] = [];
  let firstJsxOffset: number | undefined;

  const addReference = (
    specifier: string,
    importKind: ImportKind,
    offset: number,
    proof: ExtractedReference["proof"] = "PROVEN",
    note?: string,
  ): void => {
    const position = positionAt(lineIndex, offset);
    const reference: ExtractedReference = {
      specifier,
      importKind,
      line: position.line,
      column: position.column,
      proof,
    };
    if (note !== undefined) {
      reference.note = note;
    }
    references.set(referenceKey(reference), reference);
  };

  const addDiagnostic = (
    code: "DYNAMIC_IMPORT" | "DYNAMIC_REQUIRE" | "EVAL_USAGE",
    message: string,
    offset: number,
  ): void => {
    const position = positionAt(lineIndex, offset);
    diagnostics.push({
      code,
      severity: "warning",
      message,
      file: filename,
      line: position.line,
      column: position.column,
    });
  };

  const visitImportDeclaration = (node: Record<string, unknown>): void => {
    const specifier = sourceSpecifier(node);
    if (specifier === undefined) {
      return;
    }
    const specifiersRaw = readField(node, "specifiers");
    const specifiers = Array.isArray(specifiersRaw) ? specifiersRaw : [];
    const declarationKind = readField(node, "importKind");
    const typeOnly =
      specifiers.length > 0 &&
      (declarationKind === "type" ||
        declarationKind === "typeof" ||
        specifiers.every((specifierNode) => {
          if (!isRecord(specifierNode)) {
            return false;
          }
          const kind = readField(specifierNode, "importKind");
          return kind === "type" || kind === "typeof";
        }));
    const importKind: ImportKind =
      specifiers.length === 0 ? "esm-side-effect" : typeOnly ? "type-only" : "esm-static";
    addReference(specifier, importKind, sourceOffset(node));
  };

  const visitExportWithSource = (node: Record<string, unknown>): void => {
    const specifier = sourceSpecifier(node);
    if (specifier === undefined) {
      return;
    }
    const exportKind = readField(node, "exportKind");
    const specifiersRaw = readField(node, "specifiers");
    const specifiers = Array.isArray(specifiersRaw) ? specifiersRaw : [];
    const typeOnly =
      exportKind === "type" ||
      (specifiers.length > 0 && specifiers.every(isTypeOnlyExportSpecifier));
    addReference(specifier, typeOnly ? "type-only" : "esm-re-export", sourceOffset(node));
  };

  const visitCall = (node: Record<string, unknown>): void => {
    const callee = readField(node, "callee");
    const calleeType = isRecord(callee) ? readField(callee, "type") : undefined;
    if (calleeType === "Import") {
      const args = readField(node, "arguments");
      const argument = Array.isArray(args) ? args[0] : undefined;
      const specifier = staticStringValue(argument);
      if (specifier !== undefined) {
        addReference(specifier, "esm-dynamic-static-arg", nodeStart(node));
      } else {
        addDiagnostic(
          "DYNAMIC_IMPORT",
          "Dynamic import() with a non-literal argument cannot be resolved statically.",
          nodeStart(node),
        );
      }
      return;
    }
    const name = identifierName(callee);
    if (name === "require") {
      const args = readField(node, "arguments");
      const argument = Array.isArray(args) ? args[0] : undefined;
      const specifier = staticStringValue(argument);
      if (specifier !== undefined) {
        addReference(specifier, "cjs-require", nodeStart(node));
      } else {
        addDiagnostic(
          "DYNAMIC_REQUIRE",
          "Dynamic require() with a non-literal argument cannot be resolved statically.",
          nodeStart(node),
        );
      }
      return;
    }
    if (name === "eval") {
      addDiagnostic(
        "EVAL_USAGE",
        "Dynamic code execution via eval() cannot be analyzed statically.",
        nodeStart(node),
      );
      return;
    }
    if (name === "Function") {
      addDiagnostic(
        "EVAL_USAGE",
        "Dynamic code execution via Function() cannot be analyzed statically.",
        nodeStart(node),
      );
    }
  };

  const visitImportExpression = (node: Record<string, unknown>): void => {
    const specifier = sourceSpecifier(node);
    if (specifier !== undefined) {
      addReference(specifier, "esm-dynamic-static-arg", nodeStart(node));
    } else {
      addDiagnostic(
        "DYNAMIC_IMPORT",
        "Dynamic import() with a non-literal argument cannot be resolved statically.",
        nodeStart(node),
      );
    }
  };

  const trackJsx = (node: Record<string, unknown>): void => {
    const start = nodeStart(node);
    if (firstJsxOffset === undefined || start < firstJsxOffset) {
      firstJsxOffset = start;
    }
  };

  const visitNode = (node: Record<string, unknown>): void => {
    const type = readField(node, "type");
    switch (type) {
      case "ImportDeclaration":
        visitImportDeclaration(node);
        break;
      case "ExportNamedDeclaration":
      case "ExportAllDeclaration":
        visitExportWithSource(node);
        break;
      case "CallExpression":
      case "OptionalCallExpression":
        visitCall(node);
        break;
      case "NewExpression":
        if (identifierName(readField(node, "callee")) === "Function") {
          addDiagnostic(
            "EVAL_USAGE",
            "Dynamic code execution via new Function() cannot be analyzed statically.",
            nodeStart(node),
          );
        }
        break;
      case "ImportExpression":
        visitImportExpression(node);
        break;
      case "JSXElement":
      case "JSXFragment":
        trackJsx(node);
        break;
      default:
        break;
    }
  };

  const stack: unknown[] = [program];
  while (stack.length > 0) {
    const current = stack.pop();
    if (Array.isArray(current)) {
      for (let index = current.length - 1; index >= 0; index -= 1) {
        stack.push(current[index]);
      }
      continue;
    }
    if (!isRecord(current)) {
      continue;
    }
    if (typeof readField(current, "type") === "string") {
      visitNode(current);
    }
    const keys = Object.keys(current).sort(compareText);
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      const key = keys[index];
      if (key === undefined || SKIPPED_AST_KEYS.has(key)) {
        continue;
      }
      const child = readField(current, key);
      if (typeof child === "object" && child !== null) {
        stack.push(child);
      }
    }
  }

  const hasJsx = firstJsxOffset !== undefined;
  if (firstJsxOffset !== undefined) {
    addReference(
      "react/jsx-runtime",
      "jsx-runtime",
      firstJsxOffset,
      "ADAPTER",
      "JSX syntax present",
    );
  }

  return {
    ok: true,
    references: sortExtractedReferences([...references.values()]),
    diagnostics: sortDiagnostics(diagnostics),
    hasJsx,
  };
}
