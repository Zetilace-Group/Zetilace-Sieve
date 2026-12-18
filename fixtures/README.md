# Test Fixtures — Zetilace Sieve

This directory contains minimal, self-contained, deterministic repositories used to verify `@zetilace/sieve-graph`, `@zetilace/sieve-analyzer`, `@zetilace/sieve-reporter`, and CLI end-to-end tests.

**Important:** Never run `npm install` or `pnpm install` inside fixture folders. No `node_modules/` should ever exist here; lockfiles are hand-crafted to mirror real registry formats so tests stay fast, offline, and deterministic.

## v0.1 Core Fixtures (Phase 1)

| Fixture | Lockfile | Primary Adapters | What It Verifies |
| :--- | :--- | :--- | :--- |
| `node-basic/` | `package-lock.json` (v3) | `node` | Used dep, `UNUSED` dep, `PHANTOM` import, dev tool used only in `package.json` `scripts` (`CONFIG_OR_PLUGIN`), duplicate transitive versions, transitive cycle, dynamic `require(var)` (`INDETERMINATE`), and Node built-in exclusion (`node:fs`) |
| `react-vite/` | `pnpm-lock.yaml` | `node`, `react` | `tsconfig.json` path aliases, JSX/TSX runtime usage, `React.lazy(() => import(...))`, CSS/asset imports, `import type` (`type-only` vs runtime), unused dep, and Vite config plugin detection |
| `nextjs-app/` | `yarn.lock` | `node`, `next` | App Router & Pages Router conventions (`app/page.tsx`, `app/layout.tsx`, `app/api/health/route.ts`, `middleware.ts`), `"use client"` vs `"use server"` boundary tagging, `next/dynamic`, and `next.config.ts` (`transpilePackages`/plugins) |
| `expo-rn/` | `bun.lock` (text JSONC) | `node`, `expo` | Platform extensions (`.ios.ts`, `.android.ts`, `.native.ts`), `app.json` config plugins, `babel.config.js` presets/plugins, `metro.config.js`, and a legacy `/* @flow */` `.js` file exercising the `@babel/parser` fallback |
| `pnpm-monorepo/` | `pnpm-lock.yaml` | `node` (+ workspace) | `pnpm-workspace.yaml` discovery (`apps/web`, `packages/shared`), `workspace:*` exclusion as `INTERNAL_WORKSPACE`, cross-package imports, and duplicate external versions across workspaces |

## Planned Fixtures (v0.2–v0.3)

| Fixture | Milestone | Purpose |
| :--- | :---: | :--- |
| `osv-sample/` | Phase 7 | Small sanitized OSV JSON advisory set for deterministic offline SQLite sync and semver range matching |
| `reachability-app/` | Phase 8 | Minimal TS/Next.js app containing 1 `REACHABLE` call, 1 `UNREACHABLE` advisory, 1 server-only advisory isolated from client code, and 1 dynamic call downgraded to `INDETERMINATE` |
| `impact-dts/` | Phase 9 | Paired `.d.ts` package snapshots (`from/` vs `to/`) testing `REMOVED`, `SIGNATURE_CHANGED`, `TYPE_INCOMPATIBLE`, `ADDED`, and a breaking change with 0 impacted call sites |

## Rules for Adding or Modifying Fixtures

1. **Keep them tiny.** Only include files necessary to exercise the specific rule or edge case.
2. **Exclude from root TypeScript builds.** Fixture code intentionally includes unresolved packages, Flow syntax, or mixed configs; root `tsconfig` and Biome lint rules must not break on fixture anomalies.
3. **Never commit secrets or real tokens.** Use placeholder names and harmless stub modules.
4. **Preserve canonical determinism.** Avoid timestamps, random IDs, or machine-specific absolute paths.
5. **Document every expectation.** Whenever adding a case, add a row above and corresponding assertions in the matching Vitest suite.
