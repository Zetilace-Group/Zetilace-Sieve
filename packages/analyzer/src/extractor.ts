import type { DiagnosticRecord, ImportKind } from "@zetilace/sieve-graph";
import { sortDiagnostics } from "@zetilace/sieve-graph";
import { parseSync, Visitor } from "oxc-parser";

import type { ExtractedReference } from "./ast.js";
import { referenceKey, sortExtractedReferences } from "./ast.js";
import { extractFlowWithBabel } from "./flow-extractor.js";
import { createLineIndex, positionAt } from "./position.js";
import { errorMessage, isRecord, readField, summarizeParserError } from "./util.js";

export type { ExtractedReference } from "./ast.js";

export type ParserLanguage = "js" | "jsx" | "ts" | "tsx";

export interface ExtractFileOptions {
  /**
   * Stable filename used for parser diagnostics. Defaults to `filePath`;
   * callers should pass a repository-relative POSIX path.
   */
  filename?: string;
  /** Overrides extension-based language detection. */
  lang?: ParserLanguage;
}

export interface ExtractionResult {
  references: ExtractedReference[];
  diagnostics: DiagnosticRecord[];
  hasJsx: boolean;
  parseMode: "oxc" | "babel-flow" | "failed";
}

/**
 * Maps a file path to the oxc parser language. JavaScript files are parsed
 * with JSX enabled so `.js` React components parse without a fallback.
 */
export function languageForFile(filePath: string): ParserLanguage | null {
  const lower = filePath.toLowerCase();
  if (
    lower.endsWith(".d.ts") ||
    lower.endsWith(".d.mts") ||
    lower.endsWith(".d.cts") ||
    lower.endsWith(".ts") ||
    lower.endsWith(".mts") ||
    lower.endsWith(".cts")
  ) {
    return "ts";
  }
  if (lower.endsWith(".tsx")) {
    return "tsx";
  }
  if (lower.endsWith(".jsx")) {
    return "jsx";
  }
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return "jsx";
  }
  return null;
}

function identifierName(node: unknown): string | undefined {
  if (!isRecord(node)) {
    return undefined;
  }
  const type = readField(node, "type");
  if (type === "Identifier") {
    const name = readField(node, "name");
    return typeof name === "string" ? name : undefined;
  }
  if (type === "ParenthesizedExpression") {
    return identifierName(readField(node, "expression"));
  }
  return undefined;
}

function staticStringValue(node: unknown): string | undefined {
  if (!isRecord(node)) {
    return undefined;
  }
  const type = readField(node, "type");
  if (type === "ParenthesizedExpression") {
    return staticStringValue(readField(node, "expression"));
  }
  if (type === "Literal") {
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

function hasFlowPragma(sourceText: string): boolean {
  return /@flow\b/.test(sourceText);
}

/**
 * Collects local bindings created from `createRequire(...)` so calls like
 * `const load = createRequire(import.meta.url); load("pkg")` are recognized
 * as CommonJS requires instead of being invisible to static analysis.
 */
function collectRequireAliases(program: ReturnType<typeof parseSync>["program"]): Set<string> {
  const aliases = new Set<string>();
  const visitor = new Visitor({
    VariableDeclarator(node) {
      if (node.id.type !== "Identifier") {
        return;
      }
      const init = node.init;
      if (init === null || init === undefined || init.type !== "CallExpression") {
        return;
      }
      const callee = init.callee;
      let calleeName: string | undefined;
      if (callee.type === "Identifier") {
        calleeName = callee.name;
      } else if (callee.type === "MemberExpression" && callee.property.type === "Identifier") {
        calleeName = callee.property.name;
      }
      if (calleeName === "createRequire") {
        aliases.add(node.id.name);
      }
    },
  });
  visitor.visit(program);
  return aliases;
}

function oxcExtraction(
  parsed: ReturnType<typeof parseSync>,
  sourceText: string,
  filename: string,
): ExtractionResult {
  const lineIndex = createLineIndex(sourceText);
  const requireAliases = collectRequireAliases(parsed.program);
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

  for (const staticImport of parsed.module.staticImports) {
    const specifier = staticImport.moduleRequest.value;
    const entries = staticImport.entries;
    const typeOnly = entries.length > 0 && entries.every((entry) => entry.isType);
    const importKind: ImportKind =
      entries.length === 0 ? "esm-side-effect" : typeOnly ? "type-only" : "esm-static";
    addReference(specifier, importKind, staticImport.moduleRequest.start);
  }

  for (const staticExport of parsed.module.staticExports) {
    let firstRequest: { value: string; start: number } | undefined;
    let allType = true;
    for (const entry of staticExport.entries) {
      const request = entry.moduleRequest;
      if (request === null || request === undefined) {
        continue;
      }
      if (firstRequest === undefined) {
        firstRequest = request;
      }
      if (!entry.isType) {
        allType = false;
      }
    }
    if (firstRequest === undefined) {
      continue;
    }
    addReference(firstRequest.value, allType ? "type-only" : "esm-re-export", firstRequest.start);
  }

  const trackJsx = (offset: number): void => {
    if (firstJsxOffset === undefined || offset < firstJsxOffset) {
      firstJsxOffset = offset;
    }
  };

  const visitor = new Visitor({
    CallExpression(node) {
      const calleeName = identifierName(node.callee);
      if (
        calleeName === "require" ||
        (calleeName !== undefined && requireAliases.has(calleeName))
      ) {
        const specifier = staticStringValue(node.arguments[0]);
        if (specifier !== undefined) {
          addReference(specifier, "cjs-require", node.start);
        } else {
          addDiagnostic(
            "DYNAMIC_REQUIRE",
            "Dynamic require() with a non-literal argument cannot be resolved statically.",
            node.start,
          );
        }
        return;
      }
      if (calleeName === "eval") {
        addDiagnostic(
          "EVAL_USAGE",
          "Dynamic code execution via eval() cannot be analyzed statically.",
          node.start,
        );
        return;
      }
      if (calleeName === "Function") {
        addDiagnostic(
          "EVAL_USAGE",
          "Dynamic code execution via Function() cannot be analyzed statically.",
          node.start,
        );
      }
    },
    NewExpression(node) {
      if (identifierName(node.callee) === "Function") {
        addDiagnostic(
          "EVAL_USAGE",
          "Dynamic code execution via new Function() cannot be analyzed statically.",
          node.start,
        );
      }
    },
    ImportExpression(node) {
      const specifier = staticStringValue(node.source);
      if (specifier !== undefined) {
        addReference(specifier, "esm-dynamic-static-arg", node.start);
      } else {
        addDiagnostic(
          "DYNAMIC_IMPORT",
          "Dynamic import() with a non-literal argument cannot be resolved statically.",
          node.start,
        );
      }
    },
    TSImportEqualsDeclaration(node) {
      const moduleReference = node.moduleReference;
      if (moduleReference.type !== "TSExternalModuleReference") {
        return;
      }
      const specifier = staticStringValue(moduleReference.expression);
      if (specifier === undefined) {
        return;
      }
      const importKind: ImportKind = node.importKind === "type" ? "type-only" : "cjs-require";
      addReference(specifier, importKind, moduleReference.expression.start);
    },
    TSImportType(node) {
      const specifier = staticStringValue(node.source);
      if (specifier !== undefined) {
        addReference(specifier, "type-only", node.source.start);
      }
    },
    JSXElement(node) {
      trackJsx(node.start);
    },
    JSXFragment(node) {
      trackJsx(node.start);
    },
  });
  visitor.visit(parsed.program);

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
    references: sortExtractedReferences([...references.values()]),
    diagnostics: sortDiagnostics(diagnostics),
    hasJsx,
    parseMode: "oxc",
  };
}

function failedResult(
  filename: string,
  oxcMessages: readonly string[],
  babelError?: string,
): ExtractionResult {
  const detail = babelError
    ? `oxc-parser (${summarizeParserError(oxcMessages)}) and @babel/parser fallback (${summarizeParserError([babelError])})`
    : summarizeParserError(oxcMessages);
  const diagnostic: DiagnosticRecord = {
    code: "PARSE_FAILED",
    severity: "warning",
    message: `Unable to parse ${filename}: ${detail}`,
    file: filename,
  };
  return {
    references: [],
    diagnostics: [diagnostic],
    hasJsx: false,
    parseMode: "failed",
  };
}

/**
 * Extracts static, type-only, dynamic, and JSX references from one source file.
 *
 * `oxc-parser` is always tried first. When it rejects Flow syntax in a
 * JavaScript file, `@babel/parser` is imported lazily and retried with the Flow
 * plugin; successful fallbacks emit `PARSE_FALLBACK_FLOW`.
 */
export async function extractFileImports(
  filePath: string,
  sourceText: string,
  options: ExtractFileOptions = {},
): Promise<ExtractionResult> {
  const filename = options.filename ?? filePath;
  const language = options.lang ?? languageForFile(filePath);
  if (language === null) {
    return failedResult(filename, [`Unsupported source file extension: ${filename}`]);
  }

  let parsed: ReturnType<typeof parseSync> | undefined;
  let errorMessages: string[] = [];
  try {
    parsed = parseSync(filename, sourceText, {
      lang: language,
      sourceType: "unambiguous",
    });
    if (parsed.errors.length > 0) {
      errorMessages = parsed.errors.map((error) => error.message);
      parsed = undefined;
    }
  } catch (error) {
    errorMessages = [errorMessage(error)];
    parsed = undefined;
  }

  if (parsed !== undefined) {
    return oxcExtraction(parsed, sourceText, filename);
  }

  const flowEligible =
    language === "jsx" &&
    (hasFlowPragma(sourceText) || errorMessages.some((message) => /flow/i.test(message)));
  if (!flowEligible) {
    return failedResult(filename, errorMessages);
  }

  const flow = await extractFlowWithBabel(sourceText, filename);
  if (!flow.ok) {
    return failedResult(filename, errorMessages, flow.error ?? "unknown parser error");
  }

  const fallbackDiagnostic: DiagnosticRecord = {
    code: "PARSE_FALLBACK_FLOW",
    severity: "info",
    message: "Flow syntax detected; parsed with the @babel/parser fallback.",
    file: filename,
  };
  return {
    references: flow.references,
    diagnostics: sortDiagnostics([...flow.diagnostics, fallbackDiagnostic]),
    hasJsx: flow.hasJsx,
    parseMode: "babel-flow",
  };
}
