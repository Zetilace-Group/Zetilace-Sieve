# Changelog

All notable changes to **Zetilace Sieve** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) alongside JSON output `schemaVersion` (`1.0.0`).

## [Unreleased]

### Planned — `0.1.0` (Deterministic MVP)
- Monorepo scaffold with `pnpm` workspaces, strict TypeScript ESM, `tsup`, Biome, and Vitest.
- Deterministic fixture suite (`node-basic`, `react-vite`, `nextjs-app`, `expo-rn`, `pnpm-monorepo`).
- `@zetilace/sieve-graph`: parsers for `package-lock.json` (v2/v3), `pnpm-lock.yaml` (v6/v9), `yarn.lock` (v1 & Berry YAML), and `bun.lock` (text JSONC), plus iterative BFS shortest paths, cycle detection, and duplicate version grouping.
- `@zetilace/sieve-analyzer`: `oxc-parser`, `oxc-resolver`, lazy `@babel/parser` Flow fallback, honest `INDETERMINATE` diagnostics, and adapters for `node`, `react`, `next` (with client/server boundary tagging), and `expo`.
- `@zetilace/sieve-reporter`: canonical JSON (`schemaVersion: "1.0.0"`), SARIF 2.1.0, offline standalone editorial HTML (*Warm Editorial Minimalism*, light/dark + print CSS), and calm terminal output.
- `@zetilace/sieve` CLI (`zsieve` / `sieve`): `scan`, `trace`, `unused`, `report`, policy exit codes (`0`–`3`), and self-scan dogfooding.

### Planned — `0.2.0` (Intelligence & Reachability)
- `@zetilace/sieve-intel`: offline OSV snapshot importer and local SQLite cache (`zsieve intel sync`, `zsieve intel status`).
- `@zetilace/sieve-reachability`: opt-in lazy TypeScript Compiler API call-graph proofs honoring Next.js client/server boundaries (`zsieve reach`).

### Planned — `0.3.0` (Change Impact & AI Agent Interface)
- `@zetilace/sieve-impact`: `.d.ts` public API surface diff mapped directly to affected repository call sites (`zsieve impact`).
- `@zetilace/sieve-mcp`: isolated read-only MCP server exposing structured Sieve tools for AI coding agents.

### Planned — `1.0.0` (Production Readiness)
- Hardened real-world open-source teardown benchmarks and reproducible research publication.
- Frozen schema `1.0.0`, CI workflow templates, and complete reference documentation.
