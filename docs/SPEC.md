# Product Specification — Zetilace Sieve

**Tagline:** *From declared packages to proven reachability.*  
**Status:** Active Blueprint (`v0.1` → `v1.0`)

## 1. Fundamental Problem
Reading `package.json` or running a flat CVE scanner does not tell an engineer the truth about a codebase. Sieve exists to answer six concrete questions with deterministic proof:

1. Is each declared package **actually used**? *(v0.1)*
2. **Which files and lines** depend on each package? *(v0.1)*
3. How do **transitive dependencies** and version duplicates shape the graph? *(v0.1)*
4. Can a known vulnerability **actually reach application code** from real entry points? *(v0.2)*
5. If a dependency changes version, **which components are impacted**? *(v0.3)*
6. Does the version change introduce **API compatibility risks**? *(v0.3)*

## 2. Core Model: Declared vs Effective Dependencies
Every analyzed package must be categorized clearly:
- **Declared (`direct`):** Listed in `dependencies`, `devDependencies`, `peerDependencies`, or `optionalDependencies` of a workspace manifest.
- **Effective (`used`):** Proven reachable by static import/require/JSX analysis, or recognized by a framework adapter (config plugin, autolinking, convention entry, CLI script).
- **Phantom / Undeclared Import:** Imported directly in source code without being declared in that workspace's `package.json` (relying accidentally on hoisting/transitives).
- **Unused Declared:** Declared in `package.json` with zero proven references AND zero dynamic/indeterminate signals touching it.
- **Indeterminate:** Cannot be statically proven safe or unused (e.g., `require(variable)`, dynamic `import(expr)`, `eval()`, opaque bundler plugin).
- **Internal Workspace:** Another package belonging to the same monorepo — never misreported as an external missing/unused npm dependency.

## 3. Release Milestones
### v0.1 — Deterministic MVP
- **Graph Engine (`@zetilace/graph`):** Parse `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock` (text JSONC). Build full directed dependency graph with shortest transitive chains, cycle detection, and duplicate package versions.
- **Code Usage Analyzer (`@zetilace/analyzer`):** AST parsing via `oxc-parser` (+ `@babel/parser` Flow fallback), module resolution via `oxc-resolver` (`tsconfig.json` paths, `exports`/`imports`), and adapters for Node/Monorepo, React (Vite/SPA), Next.js (App & Pages Router), and React Native/Expo.
- **Reporter (`@zetilace/reporter`):** Deterministic JSON, SARIF (static analysis interchange), and standalone offline HTML report (*Warm Editorial Minimalism*, print-to-PDF ready).
- **CLI (`@zetilace/sieve`):** Commands `scan`, `trace`, `unused`, `report`.

### v0.2 — Intelligence & Reachability
- **Dependency Intelligence (`@zetilace/intel`):** Offline-capable OSV vulnerability snapshot importer + local SQLite cache + normalized package metadata (license, deprecation, maintenance markers).
- **Vulnerability Reachability (`@zetilace/reachability`):** Opt-in lazy call-graph analysis using TypeScript Compiler API from declared/framework entry points (respecting Next.js `"use client"` vs `"use server"` boundaries) outputting `REACHABLE`, `UNREACHABLE`, or `INDETERMINATE` proof chains.

### v0.3 — Change Impact & AI Agent Interface
- **Change Impact Engine (`@zetilace/impact`):** Compare public `.d.ts` API surfaces across two versions of a package and map breaking symbol changes directly to application call sites.
- **MCP Companion (`@zetilace/sieve-mcp`):** Read-only Model Context Protocol server exposing structured tools (`sieve_scan`, `sieve_trace`, `sieve_unused`, `sieve_reachability`, `sieve_impact`) so AI coding agents verify dependency consequences before modifying `package.json`.

### v1.0 — Production Readiness
- Hardened fixtures, real-world open-source teardown benchmarks, stable JSON schema `1.0.0`, complete documentation, and deterministic CI integration examples.

## 4. CLI Command Contract
Binary: `zsieve` (alias: `sieve`).

| Command | Purpose | Primary Flags |
| :--- | :--- | :--- |
| `zsieve scan [dir]` | Full v0.1+ scan (graph + usage + summary) | `--format <text\|json\|sarif\|html>`, `--out <path>`, `--adapter <auto\|node\|react\|next\|expo>`, `--offline`, `--fail-on <none\|phantom\|unused\|reachable>`, `--no-color` |
| `zsieve trace <pkg>` | Show shortest transitive chains & direct code usages for `<pkg>` | `--workspace <name>`, `--max-paths <n>`, `--format <text\|json>` |
| `zsieve unused [dir]` | List unused, phantom, and indeterminate packages cleanly | `--include-dev`, `--format <text\|json>`, `--fail-on-unused` |
| `zsieve report [dir]` | Generate standalone offline HTML editorial report (or JSON/SARIF) | `--out <file>`, `--theme <light\|dark>`, `--title <text>` |
| `zsieve intel sync` *(v0.2)* | Import/update local offline OSV snapshot into SQLite cache | `--from <archive-or-dir>`, `--cache-dir <path>` |
| `zsieve reach [dir]` *(v0.2)* | Run call-graph reachability against local intel snapshot | `--advisory <id>`, `--format <text\|json\|sarif\|html>` |
| `zsieve impact <pkg> <from> <to>` *(v0.3)* | Diff `.d.ts` public API and map affected repo call sites | `--format <text\|json\|html>` |

## 5. Exit Codes
- `0` — Scan completed cleanly and passed `--fail-on` threshold (or `--fail-on none`).
- `1` — Scan completed cleanly, policy threshold triggered (e.g. phantom/unused/reachable findings).
- `2` — Input/configuration error (missing manifest, invalid flag, unsupported binary lockfile without adapter).
- `3` — Unexpected internal runtime error.

## 6. Hard Quality Guarantees
- Zero network calls during `scan`, `trace`, `unused`, `report`, `reach`, or `impact` when `--offline` is enabled (and no source code ever leaves the machine even without `--offline`).
- Identical inputs MUST produce byte-identical JSON output (excluding optional explicit `--timestamp` metadata).
- Every reported `UNUSED` or `UNREACHABLE` claim must explain what rules were checked; any dynamic ambiguity downgrades to `INDETERMINATE`.