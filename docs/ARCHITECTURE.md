# Technical Architecture — Zetilace Sieve

## 1. Monorepo Layout
```text
root_project_name/
├── packages/
│   ├── graph/          # @zetilace/sieve-graph — manifests, lockfiles, graph engine
│   ├── analyzer/       # @zetilace/sieve-analyzer — AST, resolution, framework adapters
│   ├── intel/          # @zetilace/sieve-intel — OSV offline snapshot & SQLite (v0.2)
│   ├── reachability/   # @zetilace/sieve-reachability — lazy TS call-graph proofs (v0.2)
│   ├── impact/         # @zetilace/sieve-impact — .d.ts API surface diff (v0.3)
│   ├── reporter/       # @zetilace/sieve-reporter — JSON, SARIF, editorial HTML
│   ├── cli/            # @zetilace/sieve — thin CLI entrypoint (zsieve / sieve)
│   └── mcp/            # @zetilace/sieve-mcp — optional MCP server (v0.3)
├── fixtures/           # Deterministic test repositories
│   ├── node-basic/
│   ├── react-vite/
│   ├── nextjs-app/
│   ├── expo-rn/
│   └── pnpm-monorepo/
├── docs/               # Specifications, schema, architecture, design system
├── AGENTS.md
├── PROGRESS.md
└── PROMPTS.md
```

For v0.1, create and wire the four active packages (`graph`, `analyzer`, `reporter`, `cli`). Leave `intel`, `reachability`, `impact`, and `mcp` for their respective phases so the workspace stays lean and compiles fast.

## 2. Tech Stack by Layer
| Layer | Tooling | Engineering Rationale |
| :--- | :--- | :--- |
| Runtime & Workspace | Node.js LTS + `pnpm` workspaces | Standard runtime across dev machines and CI; strict hoisting prevents phantom deps in Sieve itself |
| Language & Build | TypeScript (strict, ESM) + `tsup` | Fast builds and direct access to TS semantics |
| Lint / Format / Test | `Biome` + `Vitest` | Minimal single-tool lint/format; fast fixture tests |
| Lockfile Parsing | Native JSON + `yaml` (minimal) | Covers `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock` (v1 & Berry YAML), `bun.lock` (text JSONC) |
| Graph Structure | Custom in-memory adjacency list | Zero heavy graph deps; clean BFS shortest path, DFS cycle detection, duplicate detection |
| Fast AST & Resolution | `oxc-parser` + `oxc-resolver` | Rust-speed parsing (TS/JS/JSX/TSX) and `tsconfig.json` / `exports` / `imports` resolution |
| Flow Fallback | `@babel/parser` (lazy fallback) | Handles legacy Flow syntax found in some React Native libraries |
| Deep Semantics (v0.2+) | `typescript` Compiler API (lazy opt-in) | Barrel re-exports, call-graph construction, `.d.ts` public API diffs |
| Local Intel Store (v0.2) | Local SQLite (`node:sqlite` if stable in runtime or `better-sqlite3`) + OSV offline snapshot | Fast offline vulnerability & metadata lookup |
| CLI & Validation | `citty` (or `commander`), `picocolors`, `valibot` (or `zod`) | Tiny footprint, strict schema validation |
| Reporting | Pure static HTML + inline SVG + tiny vanilla JS | Zero CDN, offline-safe, print-to-PDF ready |
| AI Integration (v0.3) | `@modelcontextprotocol/sdk` (isolated in `packages/mcp`) | Never bloats core CLI dependencies |

> Rule: Before installing packages, verify exact compatible stable versions via `pnpm`/npm registry. Do not install unused convenience packages.

## 3. Data Pipeline
```text
[Workspace Root]
   │
   ├─► 1. Workspace Discovery (root + workspace globs + lockfile detection)
   ├─► 2. Graph Engine (manifests + lockfile → DependencyGraph)
   ├─► 3. Adapter Detection (auto-detect node / react / next / expo per workspace)
   ├─► 4. Entry Point & Non-Import Collector (configs, scripts, plugins, routes)
   ├─► 5. AST Extractor (oxc-parser → static imports, re-exports, require, JSX, dynamic flags)
   ├─► 6. Module Resolver (oxc-resolver → local file vs external package vs internal workspace)
   ├─► 7. Usage Ledger (classify USED / UNUSED / PHANTOM / INDETERMINATE / CONFIG_OR_PLUGIN / INTERNAL)
   ├─► 8. [v0.2] Intel + Reachability Enrichment (OSV snapshot → lazy TS call-graph proof)
   ├─► 9. [v0.3] Change Impact Engine (.d.ts diff → affected source locations)
   └─► 10. Canonical Sort & Reporter (JSON / SARIF / Editorial HTML / Terminal)
```

## 4. Graph Engine Details (`@zetilace/sieve-graph`)
- **Supported Lockfiles:**
  - `package-lock.json` (lockfileVersion 2 & 3; graceful warning on v1)
  - `pnpm-lock.yaml` (parse `packages`/`snapshots` & importer edges across v6/v9 layouts)
  - `yarn.lock` (Classic v1 text format & Berry YAML format)
  - `bun.lock` (JSONC text format; strip comments & trailing commas safely)
  - `bun.lockb` (binary): emit explicit unsupported-binary error telling user how to generate text `bun.lock` or run `bun` adapter.
- **Algorithms (pure functions, deterministic):**
  - Shortest dependency paths (BFS) from workspace roots to any package ID (capped via `--max-paths` for CLI display, canonical lexicographic tie-break).
  - Cycle detection (iterative Tarjan or DFS color marking — never recursive stack overflow on huge graphs).
  - Duplicate version detection (group by package name; flag names resolving to >1 version).
  - Depth calculation & declared-vs-transitive separation.

## 5. Framework Adapters (`@zetilace/sieve-analyzer`)
Each adapter implements a clean interface:
```ts
export interface FrameworkAdapter {
  readonly id: "node" | "react" | "next" | "expo";
  detect(workspace: WorkspaceInfo): boolean;
  getEntryPoints(workspace: WorkspaceInfo): string[];
  getResolverOverrides(workspace: WorkspaceInfo): ResolverOverrides;
  extractNonImportUsages(workspace: WorkspaceInfo): NonImportUsage[];
  classifyBoundary?(filePath: string, sourceText: string): CodeBoundary;
}
```

### Adapter Rules
1. **`node` (Base + Monorepo):**
   - Always active as baseline.
   - Recognizes workspace packages (`workspace:*` or local path matches) as `INTERNAL_WORKSPACE`.
   - Parses `package.json` `scripts`, `bin`, `main`, `module`, `exports` for direct CLI tool invocations (e.g., `vitest`, `tsup`, `biome`, `eslint`, `prettier`, `tsc`) so build/test tools are tagged `CONFIG_OR_PLUGIN` instead of falsely `UNUSED`.
   - Reads TypeScript config `extends` / `types` and common config files (`vite.config.*`, `tsconfig.json`, `babel.config.*`, `postcss.config.*`, `tailwind.config.*`).
2. **`react` (Vite / SPA):**
   - Detects `react` + (`vite` or SPA entry HTML).
   - Entry points: `index.html` script references, `src/main.*`, `src/index.*`.
   - Recognizes JSX/TSX runtime imports (`react/jsx-runtime`), `React.lazy(() => import(...))`, CSS/font/asset imports, and `sideEffects` imports.
3. **`next` (App & Pages Router):**
   - Detects `next` in manifest dependencies.
   - Entry points: Next.js file conventions under `app/` and `src/app/` (`page`, `layout`, `loading`, `error`, `not-found`, `global-error`, `route`, `template`, `default`, `middleware`, `instrumentation`) and `pages/` / `src/pages/`.
   - Reads `next.config.*` (`transpilePackages`, plugins, loaders) and `next/dynamic` imports.
   - Boundary tagging: `"use client"` → `"client"`, `"use server"` → `"server"`, API `route.*` / `middleware.*` / Server Components → `"server"`, shared modules → `"shared"`. Store on every evidence record for v0.2 reachability!
4. **`expo` (React Native & Expo):**
   - Detects `react-native` or `expo`.
   - Resolver overrides: platform extensions in order (`.ios.ts`, `.ios.tsx`, `.android.ts`, `.android.tsx`, `.native.ts`, `.native.tsx`, `.web.ts`, `.web.tsx`, `.ts`, `.tsx`, `.js`, `.jsx`) and Metro-compatible `mainFields`.
   - Non-import usages:
     - `app.json` / `app.config.*` `plugins` array (Expo config plugins).
     - `babel.config.*` presets & plugins (e.g., `react-native-reanimated/plugin`, `babel-preset-expo`).
     - `metro.config.*` transformers/plugins.
     - Autolinked native packages (`react-native.config.*`, or known native markers such as `react-native-config.js` / `expo-module.config.json` inside `node_modules` if present — fallback to `INDETERMINATE` when native linking cannot be checked offline).
   - Handles Flow syntax in legacy RN packages by retrying parse with `@babel/parser` (Flow plugin enabled) ONLY when `oxc-parser` reports a Flow syntax failure.

## 6. Handling Dynamic Code & Package Name Normalization
- Strip scoped subpaths properly: `@scope/pkg/sub/path` → `@scope/pkg`; `lodash/debounce` → `lodash`.
- Ignore Node built-in modules (`node:fs`, `fs`, `path`, `crypto`, etc.) — track separately as `nodeBuiltins` if desired, never flag as phantom npm packages.
- Type-only imports (`import type { Foo } from "bar"`) MUST be recorded with `importKind: "type-only"` so Sieve distinguishes `@types/*` / build-time types from runtime usage (crucial for v0.2 vulnerability reachability!).
- Dynamic constructs (`require(expr)`, `import(expr)`, `eval(...)`, `new Function(...)`) emit an `INDETERMINATE` diagnostic with exact `file:line:column`. Never pretend the scan was exhaustive.

## 7. Security & Performance Guardrails
- Skip `node_modules/`, `.git/`, `dist/`, `build/`, `.next/`, `.expo/`, `coverage/` when scanning app source files (honor `.gitignore` where practical + explicit ignore list).
- Set safe file-size guards (e.g., skip minified bundle files > 2 MB with an explicit `INDETERMINATE` warning).
- Enforce `maxDepth` on lockfile/graph traversal and iterative graph algorithms so cyclic or massive monorepos never crash with stack overflow.
- HTML reporter must strictly escape all package names, file paths, and code snippets to prevent XSS inside generated reports.

## 8. Optional MCP Companion (`@zetilace/sieve-mcp`)
- **Isolation:** `@zetilace/sieve-mcp` is a separate publishable package that depends on the core workspace libraries (`graph`, `analyzer`, `intel`, `reachability`, `impact`, `reporter`) plus `@modelcontextprotocol/sdk` and `zod`. It is never imported by `@zetilace/sieve`, and the core CLI package does not depend on it.
- **Transport & binary:** Stdio MCP server exposed as `zsieve-mcp` / `sieve-mcp`. The configured workspace root comes from `--root <dir>`, `SIEVE_MCP_ROOT`, or the process working directory; the root is canonicalized with `realpath`.
- **Read-only tools:** `sieve_scan`, `sieve_trace`, `sieve_unused`, `sieve_reachability`, and `sieve_impact` are registered with read-only MCP annotations (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`).
- **Validation:** Every tool has a strict Zod object schema rejecting unknown keys. Inputs are validated again inside the handler before execution. `packageName`, `adapter`, `maxPaths`, `advisory`, `workspace`, and paths are bounded and normalized.
- **Path containment:** All path inputs (`path`, `cacheDir`, `from`, `to`) must be relative paths inside the configured workspace root. Absolute paths, `..` traversal segments, missing paths, and symlink escapes outside the canonical root are rejected before any analysis runs.
- **Output contract:** Tools return deterministic JSON text content with `schemaVersion: "1.0.0"` and no `generatedAt` timestamp. `sieve_scan`, `sieve_reachability`, and `sieve_impact` return canonical `SieveReport` envelopes; `sieve_trace` and `sieve_unused` return focused deterministic JSON envelopes using the same repository metadata conventions as the core CLI.
- **No CLI coupling:** The MCP server uses a small internal report builder over the core libraries instead of importing `@zetilace/sieve` CLI internals.