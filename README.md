# Zetilace Sieve

> **From declared packages to proven reachability.**  
> Deterministic, local-first software dependency intelligence for the TypeScript & JavaScript ecosystem — built by **Zetilace** (*Labs × Systems*). *From First Logic to Infinite Scale.*

[![Status: v1.0.0](https://img.shields.io/badge/status-v1.0.0-D97757?style=flat-square)](#roadmap)
[![Ecosystem: TypeScript / JS](https://img.shields.io/badge/ecosystem-TS_%2F_JS-191919?style=flat-square)](#supported-ecosystems--lockfiles)
[![Mode: Local-First & Offline](https://img.shields.io/badge/mode-local--first_%2F_offline-5C5A55?style=flat-square)](#privacy--offline-guarantee)
[![License: MIT](https://img.shields.io/badge/license-MIT-2E5A44?style=flat-square)](LICENSE)

---

## Why Sieve Exists

Reading `package.json` or running a flat vulnerability scanner rarely tells engineers the truth about a codebase. **Zetilace Sieve** maps the full dependency graph, inspects real AST usage, and follows reachable call sites so every finding is backed by exact, verifiable evidence instead of opaque risk scores.

Sieve answers six concrete questions:

1. Is each declared package **actually used**? *(v0.1)*
2. **Which files and lines** depend on each package? *(v0.1)*
3. How do **transitive dependencies**, cycles, and duplicate versions shape the graph? *(v0.1)*
4. Can a known vulnerability **actually reach application code** from real entry points? *(v0.2)*
5. If a dependency changes version, **which components are impacted**? *(v0.3)*
6. Does a version bump introduce **API compatibility risks**? *(v0.3)*

## Declared vs Effective Model

Every package in a workspace is classified with explicit proof strength:

| Status | Meaning |
| :--- | :--- |
| `USED` | Proven referenced by static import, re-export, `require()`, JSX runtime, or static dynamic `import()` |
| `CONFIG_OR_PLUGIN` | Referenced via framework config, Expo plugins, Babel/Metro config, or `package.json` scripts |
| `INTERNAL_WORKSPACE` | Belongs to the same monorepo — never misreported as an external npm dependency |
| `UNUSED` | Declared in manifest with zero proven references and no dynamic ambiguity touching it |
| `PHANTOM` | Imported directly in source code without being declared in that workspace's `package.json` |
| `INDETERMINATE` | Touched by dynamic constructs (`import(expr)`, `require(expr)`, `eval()`, opaque native linking) — Sieve refuses to guess |

## Supported Ecosystems & Lockfiles

- **Targets:** Node.js, React (Vite/SPA), Next.js (App & Pages Router, with `"use client"` / `"use server"` boundary tagging), React Native & Expo (platform extensions, config plugins, Flow syntax fallback), and npm/pnpm/yarn/bun monorepos.
- **Lockfiles:** `package-lock.json` (v2/v3; partial warning on v1), `pnpm-lock.yaml` (v6/v9), `yarn.lock` (Classic v1 & Berry YAML), and `bun.lock` (text JSONC). Binary `bun.lockb` emits an explicit guidance error.

## Install

**Requirements:** Node.js `>=22.18.0`; npm, pnpm, or another Node package manager. The repository itself is developed with `pnpm@12.30.1` (see `packageManager` in `package.json`).

```bash
# Published release
pnpm add -D @zetilace/sieve
# or globally
pnpm add -g @zetilace/sieve
```

> **Release status:** v1.0.0 is the first stable release; all eight workspace packages are versioned `1.0.0` against JSON `schemaVersion` `1.0.0`. Registry publication of `@zetilace/sieve@1.0.0` and `@zetilace/sieve-mcp@1.0.0` is performed from the tagged release commit. You can always build and run directly from this monorepo:

```bash
pnpm install --frozen-lockfile
pnpm build
node packages/cli/dist/index.js scan . --offline
```

## Quickstart

```bash
# Deterministic local dependency + usage scan
zsieve scan .

# Machine-readable canonical JSON (schemaVersion 1.0.0, no timestamp)
zsieve scan . --offline --format json --out sieve-report.json

# Inspect transitive chains and direct code usages for a specific package
zsieve trace lodash --max-paths 5

# List unused, phantom, and indeterminate packages (CI-friendly)
zsieve unused . --fail-on-unused

# Generate a standalone offline editorial HTML report (print-to-PDF ready)
zsieve report . --offline --out sieve-report.html --theme light

# Import an offline OSV snapshot and prove vulnerability reachability
zsieve intel sync --from osv-snapshot/ --cache-dir .sieve
zsieve reach . --offline --cache-dir .sieve --format json

# Compare two local package API surfaces and map affected call sites
zsieve impact report-kit fixtures/impact-dts/from fixtures/impact-dts/to --dir fixtures/impact-dts/app --offline
```

### CLI Reference

Both `zsieve` and `sieve` are exposed as CLI binaries (`zsieve` avoids collisions with RFC 5228 mail-filter tooling).

| Command | Milestone | Purpose and flags |
| :--- | :---: | :--- |
| `zsieve scan [dir]` | v0.1 | Full graph + usage scan. `--format text\|json\|sarif\|html`, `--out`, `--adapter auto\|node\|react\|next\|expo`, `--cache-dir`, `--offline`, `--fail-on none\|phantom\|unused\|reachable`, `--no-color` |
| `zsieve trace <pkg>` | v0.1 | Shortest transitive paths and direct code usages. `--dir`, `--workspace`, `--max-paths 1..1000`, `--format text\|json`, `--no-color` |
| `zsieve unused [dir]` | v0.1 | Focused list of `UNUSED`, `PHANTOM`, and `INDETERMINATE` dependencies. `--include-dev`, `--format text\|json`, `--fail-on-unused`, `--no-color` |
| `zsieve report [dir]` | v0.1 | Standalone offline HTML report styled in Zetilace *Warm Editorial Minimalism*. `--out`, `--theme light\|dark`, `--title`, `--format html\|json\|sarif`, `--adapter`, `--cache-dir`, `--offline` |
| `zsieve intel sync` | v0.2 | Import an offline OSV snapshot into the local SQLite cache. `--from <path>` (required), `--cache-dir` (default `.sieve`), `--format text\|json` |
| `zsieve intel status` | v0.2 | Show local intel cache status. `--cache-dir`, `--format text\|json` |
| `zsieve reach [dir]` | v0.2 | Boundary-aware call-graph vulnerability reachability proofs. `--advisory`, `--cache-dir` (default `.sieve`), `--format text\|json\|sarif\|html`, `--out`, `--adapter`, `--offline`, `--no-color` |
| `zsieve impact <pkg> <from> <to>` | v0.3 | `.d.ts` public API surface diff mapped to affected repo call sites. `<from>`/`<to>` accept local package directories, `.d.ts` files, `.tgz` tarballs, or offline version labels. `--dir`, `--format text\|json\|html`, `--out`, `--adapter`, `--offline`, `--no-color` |

### Exit Codes

- `0` — Completed cleanly and passed policy threshold.
- `1` — Completed cleanly; `--fail-on` / `--fail-on-unused` policy triggered.
- `2` — Invalid input, missing manifest, missing/invalid intel cache, or unsupported binary lockfile.
- `3` — Unexpected internal runtime error.

## MCP Server (`@zetilace/sieve-mcp`)

Sieve ships an **optional, isolated read-only MCP server** for AI coding agents. It exposes structured tools over stdio so agents can verify dependency consequences before changing `package.json` or source code.

- **Packaging:** `@zetilace/sieve-mcp` is a separate package with binaries `zsieve-mcp` and `sieve-mcp`. The core CLI (`@zetilace/sieve`) never imports it and does not depend on it or on `@modelcontextprotocol/sdk`.
- **Workspace root:** Pass `--root <dir>` or set `SIEVE_MCP_ROOT` (fallback: current working directory). Every tool path is a relative path resolved inside this canonical workspace root; absolute paths, `..` traversal segments, missing paths, and symlink escapes are rejected.
- **Read-only contract:** Every tool is registered with `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: false`. Input schemas are strict and reject unknown keys.
- **Deterministic output:** Tools return deterministic JSON text content with `schemaVersion: "1.0.0"` and no `generatedAt` timestamp.

| MCP Tool | Inputs | Output |
| :--- | :--- | :--- |
| `sieve_scan` | `path?` (default `.`), `adapter?` (`auto`), `offline?` (`true`), `cacheDir?` | Canonical `SieveReport` JSON |
| `sieve_trace` | `packageName` (required), `path?`, `workspace?`, `maxPaths?` (1–1000, default `5`) | Deterministic trace JSON (versions, shortest paths, usages) |
| `sieve_unused` | `path?`, `includeDev?` (`false`) | Deterministic findings JSON (`UNUSED`, `PHANTOM`, `INDETERMINATE`) |
| `sieve_reachability` | `path?`, `advisory?`, `cacheDir?` (default `.sieve`), `adapter?`, `offline?` (`true`) | Canonical `SieveReport` JSON with reachability proofs |
| `sieve_impact` | `packageName`, `from`, `to`, `path?`, `adapter?`, `offline?` (`true`) | Canonical `SieveReport` JSON with change impact records |

Example MCP client configuration:

```json
{
  "mcpServers": {
    "sieve": {
      "command": "zsieve-mcp",
      "args": ["--root", "/absolute/path/to/workspace"]
    }
  }
}
```

For a local source checkout before npm publication:

```bash
pnpm build
node packages/mcp/dist/index.js --root "$PWD"
```

## Privacy & Offline Guarantee

- **Zero telemetry.** Sieve never collects analytics or phone-home metrics.
- **Zero code upload.** Manifests, lockfiles, source files, and intel snapshots stay on your machine or CI runner.
- **Zero network calls.** `scan`, `trace`, `unused`, `report`, `reach`, `impact`, and all MCP tools operate on local data only. Intel snapshots are imported explicitly from local files via `zsieve intel sync --from <path>`.
- **Offline HTML reports.** Generated reports contain zero external CDN requests, fonts, scripts, or links; files are self-contained and print-to-PDF ready.
- **Deterministic output.** Identical inputs produce byte-identical JSON (`schemaVersion: "1.0.0"`), excluding explicit timestamps.

## Monorepo Architecture

```text
sieve/
├── packages/
│   ├── graph/          # @zetilace/sieve-graph — manifests, lockfiles & graph engine
│   ├── analyzer/       # @zetilace/sieve-analyzer — AST, module resolution & adapters
│   ├── intel/          # @zetilace/sieve-intel — offline OSV SQLite store (v0.2)
│   ├── reachability/   # @zetilace/sieve-reachability — lazy TS call-graph (v0.2)
│   ├── impact/         # @zetilace/sieve-impact — .d.ts API diff engine (v0.3)
│   ├── reporter/       # @zetilace/sieve-reporter — JSON, SARIF & editorial HTML
│   ├── cli/            # @zetilace/sieve — thin CLI entrypoint (zsieve / sieve)
│   └── mcp/            # @zetilace/sieve-mcp — optional read-only MCP server (v0.3)
├── fixtures/           # Deterministic test repositories
├── docs/               # Specifications, schema, architecture, design & teardown methods
└── .github/workflows/  # CI: typecheck, lint, test, build, self-scan, MCP smoke check
```

## Local Development & Verification

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm build

# Dogfooding: scan Sieve's own repository with the built CLI
node packages/cli/dist/index.js scan . --offline --format json --out /tmp/sieve-self-scan.json

# MCP binary smoke check
node packages/mcp/dist/index.js --help
node packages/mcp/dist/index.js --version
```

CI runs the same checks on every push and pull request (`.github/workflows/ci.yml`). See [CONTRIBUTING.md](CONTRIBUTING.md) for invariants and contribution guidelines.

## Self-Audit Snapshot (Phase 10)

Sieve audits itself with the built CLI (`node packages/cli/dist/index.js scan . --offline --format json`):

- **Repository self-scan:** 9 workspaces, 316 graph nodes, 54 direct declared records, 290 transitive nodes, 2 duplicate package groups, 1 cycle, **23 `USED` / 11 `CONFIG_OR_PLUGIN` / 23 `INTERNAL_WORKSPACE`**, 0 `UNUSED`, 0 `PHANTOM`, 0 `INDETERMINATE`, 0 diagnostics.
- **`@zetilace/sieve` runtime closure:** **8 direct runtime declarations** — 6 internal workspace packages (`analyzer`, `graph`, `impact`, `intel`, `reachability`, `reporter`) plus 2 external packages (`citty@0.2.2`, `valibot@1.6.0`). Reachable runtime closure from the self-scan graph: **63 nodes** (6 internal workspaces + 57 external packages, of which 37 are optional platform-specific oxc bindings and 20 are non-optional external packages). Its 2 `devDependencies` (`tsup`, `vitest`) are excluded.
- **MCP isolation:** `@modelcontextprotocol/sdk@1.32.3` and `zod@4.6.7` are dependencies of `@zetilace/sieve-mcp` only and are not reachable from the `@zetilace/sieve` CLI runtime closure.

## Roadmap

- **v0.1 (MVP):** Graph Engine, AST Code Usage Analyzer, 4 framework adapters, JSON/SARIF/HTML editorial reporter, CLI, and self-scan dogfooding. **Complete.**
- **v0.2:** Offline OSV intelligence (`@zetilace/sieve-intel`) and lazy TS call-graph reachability (`@zetilace/sieve-reachability`). **Complete.**
- **v0.3:** `.d.ts` Change Impact Engine (`@zetilace/sieve-impact`) and read-only MCP server (`@zetilace/sieve-mcp`) for AI coding agents. **Complete.**
- **v1.0:** Hardened fixtures, CI workflow, reproducible real-world OSS teardown methodology, complete reference documentation, and release checklist. **Complete — released as `1.0.0`.**

## Engineering Philosophy & Contact

Built under **Zetilace** — *From First Logic to Infinite Scale.*

- **First-Principles Clarity** — verifiable evidence over black-box scores.
- **Quiet Craftsmanship** — tiny runtime dependency tree, calm output, zero bloat.
- **Built for Compounding Scale** — clean schema contracts ready for CI and AI agents.
- **Open & Accountable** — honest `INDETERMINATE` reporting and reproducible methods.

Website: [zetilace.vercel.app](https://zetilace.vercel.app/) · GitHub: [@Zetilace-Group](https://github.com/Zetilace-Group) · LinkedIn: [Zetilace](https://linkedin.com/company/zetilace) · Email: `zetilace-hq@gmail.com`

## License

Released under the **MIT License**. Copyright (c) 2026 Zetilace Group. See [LICENSE](LICENSE) for full terms.
