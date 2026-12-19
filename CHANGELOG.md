# Changelog

All notable changes to **Zetilace Sieve** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) alongside JSON output `schemaVersion` (`1.0.0`).

## [1.0.0] - 2026-12-20

### Added

#### Phase 10 — MCP Server & Release Readiness
- `@zetilace/sieve-mcp`: optional, isolated read-only MCP server (`zsieve-mcp` / `sieve-mcp`) over stdio exposing `sieve_scan`, `sieve_trace`, `sieve_unused`, `sieve_reachability`, and `sieve_impact` for AI coding agents.
- Strict Zod input schemas, read-only tool annotations (`readOnlyHint`, `destructiveHint: false`, `idempotentHint`, `openWorldHint: false`), and canonical deterministic JSON output (`schemaVersion: "1.0.0"`, no timestamp).
- Canonical workspace-root path containment for every MCP path argument: absolute paths, `..` traversal segments, missing paths, and symlink escapes outside the configured root (`--root` / `SIEVE_MCP_ROOT`) are rejected.
- MCP Vitest suite covering tool listing and schemas, invalid/unknown arguments, deterministic responses for all five tools, path containment, and isolation from the core CLI package.
- `.github/workflows/ci.yml` running frozen install, typecheck, lint, test, build, offline self-scan, and MCP binary smoke checks.
- Complete publication documentation: README (mission, install, quickstart, CLI reference, MCP reference, offline guarantee, philosophy, license), MCP architecture section, security policy update, contributing guide refresh, and refined reproducible teardown methodology template.

#### v0.3 — Change Impact Engine
- `@zetilace/sieve-impact`: offline `.d.ts` API surface extraction (package directory, declaration file, `.tgz` tarball, or local version lookup), deterministic exported-symbol diff (`REMOVED`, `ADDED`, `SIGNATURE_CHANGED`, `TYPE_INCOMPATIBLE`), and scoped TypeScript call-site mapping.
- `zsieve impact <pkg> <from> <to>` CLI command with deterministic text/JSON/HTML output and reporter section `06` change cards and impacted-call-site KPI.
- `fixtures/impact-dts` deterministic consumer fixture (`report-kit@1.0.0` → `2.0.0`).

#### v0.2 — Dependency Intelligence & Vulnerability Reachability
- `@zetilace/sieve-intel`: offline OSV snapshot importer, local SQLite cache via Node `node:sqlite`, `semver` boundary matching, advisory/metadata queries, and `zsieve intel sync|status`.
- `@zetilace/sieve-reachability`: lazy TypeScript Compiler API call-graph analysis from framework entry points with Next.js client/server boundary propagation and deterministic `REACHABLE` / `UNREACHABLE` / `INDETERMINATE` proof chains.
- `zsieve reach [dir]` plus optional `--cache-dir` reachability enrichment on `scan` and `report`, `--fail-on reachable`, reporter section `05`, and `fixtures/reachability-app`.

#### v0.1 — Deterministic MVP
- Monorepo scaffold with `pnpm` workspaces, strict TypeScript ESM, `tsup`, Biome, and Vitest.
- Deterministic fixture suite (`node-basic`, `react-vite`, `nextjs-app`, `expo-rn`, `pnpm-monorepo`).
- `@zetilace/sieve-graph`: parsers for `package-lock.json` (v2/v3), `pnpm-lock.yaml` (v6/v9), `yarn.lock` (v1 & Berry YAML), and `bun.lock` (text JSONC), plus iterative BFS shortest paths, cycle detection, and duplicate version grouping.
- `@zetilace/sieve-analyzer`: `oxc-parser`, `oxc-resolver` (with local WASI fallback), lazy `@babel/parser` Flow fallback, honest `INDETERMINATE` diagnostics, and adapters for `node`, `react`, `next` (with client/server boundary tagging), and `expo`.
- `@zetilace/sieve-reporter`: canonical JSON (`schemaVersion: "1.0.0"`), SARIF 2.1.0, offline standalone editorial HTML (*Warm Editorial Minimalism*, light/dark + print CSS), and calm terminal output.
- `@zetilace/sieve` CLI (`zsieve` / `sieve`): `scan`, `trace`, `unused`, `report`, strict flag validation, policy exit codes (`0`–`3`), E2E tests, and self-scan dogfooding.
- Repository policies: `SECURITY.md`, `CONTRIBUTING.md`, `LICENSE` (MIT), and `docs/DESIGN_SYSTEM.md`, `docs/SPEC.md`, `docs/SCHEMA.md`, `docs/ARCHITECTURE.md`.

### Changed
- All workspace packages (`graph`, `analyzer`, `intel`, `reporter`, `reachability`, `impact`, `cli`, `mcp`) are versioned `1.0.0`, published with `publishConfig.access: "public"`, and declare `license: "MIT"` plus canonical `repository`, `homepage`, and `bugs` metadata pointing to `Zetilace-Group/Zetilace-Sieve`.
- Canonical repository links across README, CONTRIBUTING, SECURITY, PROGRESS, design system, SARIF `HELP_URI`, and the HTML report footer now point to `github.com/Zetilace-Group/Zetilace-Sieve`.
- README now reflects the complete v0.3 implementation state, installation and source-build paths, full CLI reference, MCP server reference, self-audit dependency counts, and MIT license notice.
- `docs/ARCHITECTURE.md` documents the isolated `@zetilace/sieve-mcp` package, stdio tools, and read-only path-containment model.
- `docs/TEARDOWN_METHODOLOGY.md` clarifies the 3–5 repository benchmark portfolio and exact offline reproduction commands.

### Fixed
- Node.js 22 CI verification: the `node:sqlite` `ExperimentalWarning` is filtered at module load so CLI commands keep a clean `stderr`, and the analyzer no longer emits `resolvedPath` for external packages resolved outside the analyzed repository root.
- Dogfooding fixes discovered during earlier phases: NodeNext extension aliases, WASI resolver fallback and warning filtering, foreign nested-project exclusion, pnpm multi-document lockfile merging, `@types/*` preference in node adapter tsconfig handling, `node:sqlite` specifier preservation via `createRequire`, and local `tsconfig` `extends` chains.
- Removed erroneous `--deterministic` flag mentions from documentation; deterministic JSON is always on by default.

### Security
- MCP server enforces read-only tool annotations, strict argument validation, canonical realpath containment inside the configured workspace root, and rejects path traversal or symlink escapes.
- HTML report escaping, offline-only assets, file-size guards, iterative graph algorithms, and honest `INDETERMINATE` downgrades for dynamic code remain enforced.

## Version Policy
- All workspace packages share a single version (`1.0.0` for this release) and the JSON contract is fixed at `schemaVersion: "1.0.0"`.
- Versions are bumped together; breaking schema changes require a major version bump and an update to `docs/SCHEMA.md`.

[1.0.0]: https://github.com/Zetilace-Group/Zetilace-Sieve/releases/tag/v1.0.0
