import { extractFileImports, languageForFile } from "@zetilace/sieve-analyzer";
import { describe, expect, it } from "vitest";

function sourceLineColumn(line: string, needle: string): number {
  const index = line.indexOf(needle);
  if (index === -1) {
    throw new Error(`Needle ${needle} not found in ${line}`);
  }
  return index + 1;
}

describe("extractFileImports", () => {
  it("extracts static, side-effect, type-only, re-export, require, dynamic import, and JSX references", async () => {
    const lines = [
      'import "side-effect-pkg";',
      'import def, { named } from "mixed-scope/deep";',
      'import type { OnlyType } from "type-only-pkg";',
      'import { type InlineType, value } from "inline-mixed";',
      'export { a } from "reexport-pkg";',
      'export type { B } from "type-export-pkg";',
      'export * from "star-pkg";',
      'const cjs = require("cjs-pkg");',
      'const lazy = import("lazy-pkg");',
      "const tpl = require(`template-pkg`);",
      'const view = <div data-testid="x" />;',
    ];
    const first = lines[0] ?? "";
    const second = lines[1] ?? "";
    const third = lines[2] ?? "";
    const fourth = lines[3] ?? "";
    const fifth = lines[4] ?? "";
    const sixth = lines[5] ?? "";
    const seventh = lines[6] ?? "";
    const eighth = lines[7] ?? "";
    const ninth = lines[8] ?? "";
    const tenth = lines[9] ?? "";
    const eleventh = lines[10] ?? "";

    const result = await extractFileImports("src/app.tsx", lines.join("\n"), {
      filename: "src/app.tsx",
    });

    expect(result.parseMode).toBe("oxc");
    expect(result.hasJsx).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(result.references).toEqual([
      {
        specifier: "side-effect-pkg",
        importKind: "esm-side-effect",
        line: 1,
        column: sourceLineColumn(first, '"side-effect-pkg"'),
        proof: "PROVEN",
      },
      {
        specifier: "mixed-scope/deep",
        importKind: "esm-static",
        line: 2,
        column: sourceLineColumn(second, '"mixed-scope/deep"'),
        proof: "PROVEN",
      },
      {
        specifier: "type-only-pkg",
        importKind: "type-only",
        line: 3,
        column: sourceLineColumn(third, '"type-only-pkg"'),
        proof: "PROVEN",
      },
      {
        specifier: "inline-mixed",
        importKind: "esm-static",
        line: 4,
        column: sourceLineColumn(fourth, '"inline-mixed"'),
        proof: "PROVEN",
      },
      {
        specifier: "reexport-pkg",
        importKind: "esm-re-export",
        line: 5,
        column: sourceLineColumn(fifth, '"reexport-pkg"'),
        proof: "PROVEN",
      },
      {
        specifier: "type-export-pkg",
        importKind: "type-only",
        line: 6,
        column: sourceLineColumn(sixth, '"type-export-pkg"'),
        proof: "PROVEN",
      },
      {
        specifier: "star-pkg",
        importKind: "esm-re-export",
        line: 7,
        column: sourceLineColumn(seventh, '"star-pkg"'),
        proof: "PROVEN",
      },
      {
        specifier: "cjs-pkg",
        importKind: "cjs-require",
        line: 8,
        column: sourceLineColumn(eighth, "require"),
        proof: "PROVEN",
      },
      {
        specifier: "lazy-pkg",
        importKind: "esm-dynamic-static-arg",
        line: 9,
        column: sourceLineColumn(ninth, "import("),
        proof: "PROVEN",
      },
      {
        specifier: "template-pkg",
        importKind: "cjs-require",
        line: 10,
        column: sourceLineColumn(tenth, "require"),
        proof: "PROVEN",
      },
      {
        specifier: "react/jsx-runtime",
        importKind: "jsx-runtime",
        line: 11,
        column: sourceLineColumn(eleventh, "<div"),
        proof: "ADAPTER",
        note: "JSX syntax present",
      },
    ]);
  });

  it("extracts TypeScript import-equals and import() type queries", async () => {
    const lines = [
      'import eq = require("ts-eq-pkg");',
      'import type typeEq = require("ts-type-eq-pkg");',
      'export import reEq = require("ts-reexport-eq");',
      'type Imported = import("ts-import-type-pkg").Thing;',
      'const lazy = import("ts-lazy-pkg");',
    ];
    const line0 = lines[0] ?? "";
    const line1 = lines[1] ?? "";
    const line2 = lines[2] ?? "";
    const line3 = lines[3] ?? "";
    const line4 = lines[4] ?? "";

    const result = await extractFileImports("src/ts-forms.ts", lines.join("\n"), {
      filename: "src/ts-forms.ts",
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.references).toEqual([
      {
        specifier: "ts-eq-pkg",
        importKind: "cjs-require",
        line: 1,
        column: sourceLineColumn(line0, '"ts-eq-pkg"'),
        proof: "PROVEN",
      },
      {
        specifier: "ts-type-eq-pkg",
        importKind: "type-only",
        line: 2,
        column: sourceLineColumn(line1, '"ts-type-eq-pkg"'),
        proof: "PROVEN",
      },
      {
        specifier: "ts-reexport-eq",
        importKind: "cjs-require",
        line: 3,
        column: sourceLineColumn(line2, '"ts-reexport-eq"'),
        proof: "PROVEN",
      },
      {
        specifier: "ts-import-type-pkg",
        importKind: "type-only",
        line: 4,
        column: sourceLineColumn(line3, '"ts-import-type-pkg"'),
        proof: "PROVEN",
      },
      {
        specifier: "ts-lazy-pkg",
        importKind: "esm-dynamic-static-arg",
        line: 5,
        column: sourceLineColumn(line4, "import("),
        proof: "PROVEN",
      },
    ]);
  });

  it("reports exact diagnostics for dynamic imports, requires, eval, and Function", async () => {
    const lines = [
      "const target = process.env.PKG;",
      "const a = import(target);",
      "const b = require(target);",
      'const c = eval("1 + 1");',
      'const d = new Function("return 1");',
      'const e = Function("return 1");',
    ];
    const lineImport = lines[1] ?? "";
    const lineRequire = lines[2] ?? "";
    const lineEval = lines[3] ?? "";
    const lineNewFunction = lines[4] ?? "";
    const lineFunction = lines[5] ?? "";

    const result = await extractFileImports("src/dynamic.js", lines.join("\n"), {
      filename: "src/dynamic.js",
    });

    expect(result.parseMode).toBe("oxc");
    expect(result.references).toEqual([]);
    expect(result.hasJsx).toBe(false);
    expect(result.diagnostics).toEqual([
      {
        code: "DYNAMIC_IMPORT",
        severity: "warning",
        message: "Dynamic import() with a non-literal argument cannot be resolved statically.",
        file: "src/dynamic.js",
        line: 2,
        column: sourceLineColumn(lineImport, "import("),
      },
      {
        code: "DYNAMIC_REQUIRE",
        severity: "warning",
        message: "Dynamic require() with a non-literal argument cannot be resolved statically.",
        file: "src/dynamic.js",
        line: 3,
        column: sourceLineColumn(lineRequire, "require"),
      },
      {
        code: "EVAL_USAGE",
        severity: "warning",
        message: "Dynamic code execution via eval() cannot be analyzed statically.",
        file: "src/dynamic.js",
        line: 4,
        column: sourceLineColumn(lineEval, "eval"),
      },
      {
        code: "EVAL_USAGE",
        severity: "warning",
        message: "Dynamic code execution via new Function() cannot be analyzed statically.",
        file: "src/dynamic.js",
        line: 5,
        column: sourceLineColumn(lineNewFunction, "new Function"),
      },
      {
        code: "EVAL_USAGE",
        severity: "warning",
        message: "Dynamic code execution via Function() cannot be analyzed statically.",
        file: "src/dynamic.js",
        line: 6,
        column: sourceLineColumn(lineFunction, "Function"),
      },
    ]);
  });

  it("falls back to @babel/parser for Flow syntax and records PARSE_FALLBACK_FLOW", async () => {
    const lines = [
      "/* @flow */",
      "export type Shape = {| name: string |};",
      'import type { FlowType } from "flow-type-pkg";',
      'import typeof FlowValue from "flow-typeof-pkg";',
      'export { thing } from "flow-reexport";',
      'export * from "flow-star";',
      'const dep = require("flow-cjs");',
      "const dynamic = require(name);",
      'const lazy = import("flow-lazy");',
      "const el = <span />;",
    ];
    const line2 = lines[2] ?? "";
    const line3 = lines[3] ?? "";
    const line4 = lines[4] ?? "";
    const line5 = lines[5] ?? "";
    const line6 = lines[6] ?? "";
    const line7 = lines[7] ?? "";
    const line8 = lines[8] ?? "";
    const line9 = lines[9] ?? "";

    const result = await extractFileImports("src/flow.js", lines.join("\n"), {
      filename: "src/flow.js",
    });

    expect(result.parseMode).toBe("babel-flow");
    expect(result.hasJsx).toBe(true);
    expect(result.references).toEqual([
      {
        specifier: "flow-type-pkg",
        importKind: "type-only",
        line: 3,
        column: sourceLineColumn(line2, '"flow-type-pkg"'),
        proof: "PROVEN",
      },
      {
        specifier: "flow-typeof-pkg",
        importKind: "type-only",
        line: 4,
        column: sourceLineColumn(line3, '"flow-typeof-pkg"'),
        proof: "PROVEN",
      },
      {
        specifier: "flow-reexport",
        importKind: "esm-re-export",
        line: 5,
        column: sourceLineColumn(line4, '"flow-reexport"'),
        proof: "PROVEN",
      },
      {
        specifier: "flow-star",
        importKind: "esm-re-export",
        line: 6,
        column: sourceLineColumn(line5, '"flow-star"'),
        proof: "PROVEN",
      },
      {
        specifier: "flow-cjs",
        importKind: "cjs-require",
        line: 7,
        column: sourceLineColumn(line6, "require"),
        proof: "PROVEN",
      },
      {
        specifier: "flow-lazy",
        importKind: "esm-dynamic-static-arg",
        line: 9,
        column: sourceLineColumn(line8, "import("),
        proof: "PROVEN",
      },
      {
        specifier: "react/jsx-runtime",
        importKind: "jsx-runtime",
        line: 10,
        column: sourceLineColumn(line9, "<span"),
        proof: "ADAPTER",
        note: "JSX syntax present",
      },
    ]);
    expect(result.diagnostics).toEqual([
      {
        code: "DYNAMIC_REQUIRE",
        severity: "warning",
        message: "Dynamic require() with a non-literal argument cannot be resolved statically.",
        file: "src/flow.js",
        line: 8,
        column: sourceLineColumn(line7, "require"),
      },
      {
        code: "PARSE_FALLBACK_FLOW",
        severity: "info",
        message: "Flow syntax detected; parsed with the @babel/parser fallback.",
        file: "src/flow.js",
      },
    ]);
  });

  it("emits PARSE_FAILED when oxc and the Flow fallback both fail", async () => {
    const broken = await extractFileImports("src/broken.ts", "const = ;\n", {
      filename: "src/broken.ts",
    });
    expect(broken.parseMode).toBe("failed");
    expect(broken.references).toEqual([]);
    expect(broken.hasJsx).toBe(false);
    expect(broken.diagnostics).toHaveLength(1);
    expect(broken.diagnostics[0]).toMatchObject({
      code: "PARSE_FAILED",
      severity: "warning",
      file: "src/broken.ts",
    });
    expect(broken.diagnostics[0]?.message).toContain("Unable to parse src/broken.ts");

    const brokenFlow = await extractFileImports("src/broken-flow.js", "/* @flow */\nconst = ;\n", {
      filename: "src/broken-flow.js",
    });
    expect(brokenFlow.parseMode).toBe("failed");
    expect(brokenFlow.references).toEqual([]);
    expect(brokenFlow.diagnostics).toHaveLength(1);
    expect(brokenFlow.diagnostics[0]).toMatchObject({
      code: "PARSE_FAILED",
      severity: "warning",
      file: "src/broken-flow.js",
    });
    expect(brokenFlow.diagnostics[0]?.message).toContain("@babel/parser fallback");
  });

  it("parses JSX inside plain .js files and maps extensions deterministically", async () => {
    expect(languageForFile("src/a.ts")).toBe("ts");
    expect(languageForFile("src/a.d.ts")).toBe("ts");
    expect(languageForFile("src/a.mts")).toBe("ts");
    expect(languageForFile("src/a.tsx")).toBe("tsx");
    expect(languageForFile("src/a.jsx")).toBe("jsx");
    expect(languageForFile("src/a.js")).toBe("jsx");
    expect(languageForFile("src/a.mjs")).toBe("jsx");
    expect(languageForFile("src/a.cjs")).toBe("jsx");
    expect(languageForFile("src/a.css")).toBeNull();

    const result = await extractFileImports("src/component.js", "export const C = () => <b />;\n", {
      filename: "src/component.js",
    });
    expect(result.parseMode).toBe("oxc");
    expect(result.hasJsx).toBe(true);
    expect(result.references).toHaveLength(1);
    expect(result.references[0]?.specifier).toBe("react/jsx-runtime");
    expect(result.references[0]?.importKind).toBe("jsx-runtime");
    expect(result.references[0]?.proof).toBe("ADAPTER");
    expect(result.diagnostics).toEqual([]);
  });

  it("recognizes require aliases created with createRequire", async () => {
    const lines = [
      "const load = createRequire(import.meta.url);",
      'const pkg = load("aliased-pkg");',
      "const dynamic = load(target);",
    ];
    const second = lines[1] ?? "";
    const third = lines[2] ?? "";
    const result = await extractFileImports("src/loader.ts", lines.join("\n"), {
      filename: "src/loader.ts",
    });

    expect(result.parseMode).toBe("oxc");
    expect(result.references).toEqual([
      {
        specifier: "aliased-pkg",
        importKind: "cjs-require",
        line: 2,
        column: sourceLineColumn(second, "load"),
        proof: "PROVEN",
      },
    ]);
    expect(result.diagnostics).toEqual([
      {
        code: "DYNAMIC_REQUIRE",
        severity: "warning",
        message: "Dynamic require() with a non-literal argument cannot be resolved statically.",
        file: "src/loader.ts",
        line: 3,
        column: sourceLineColumn(third, "load"),
      },
    ]);
  });
});
