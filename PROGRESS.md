# Progress Tracker — Zetilace Sieve

Update this file at the end of EVERY completed phase. Keep entries factual and concise.

## Status Overview
- **Current Phase:** Phase 0 complete → Phase 1 next (not started)
- **Latest Verified Commit:** *(working tree only — Phase 0 not yet committed)*
- **Active Schema Version:** `1.0.0`

## Phase Checklist
- [x] **Phase 0 — Bootstrap:** Monorepo skeleton, `pnpm` workspace, TypeScript strict, Biome, Vitest, `tsup`, root scripts
- [ ] **Phase 1 — Fixture Suite:** `node-basic`, `react-vite`, `nextjs-app`, `expo-rn`, `pnpm-monorepo`
- [ ] **Phase 2 — Graph Engine (`@zetilace/sieve-graph`):** Lockfile parsers (`npm`, `pnpm`, `yarn v1/berry`, `bun.lock`), BFS shortest paths, cycle & duplicate detection, tests
- [ ] **Phase 3 — Analyzer Core (`@zetilace/sieve-analyzer`):** `oxc-parser`, `oxc-resolver`, `@babel/parser` Flow fallback, static/dynamic/type-only extraction, `INDETERMINATE` tracking, tests
- [ ] **Phase 4 — Framework Adapters:** `node`, `react`, `next` (App/Pages + client/server boundaries), `expo` (platform extensions + config plugins + Babel/Metro), fixture tests
- [ ] **Phase 5 — Reporter (`@zetilace/sieve-reporter`):** Deterministic JSON, SARIF, standalone offline HTML editorial report (light/dark + print CSS), XSS escaping tests
- [ ] **Phase 6 — CLI & Dogfooding (`@zetilace/sieve`):** `scan`, `trace`, `unused`, `report`, exit codes, E2E tests, self-scan dogfooding (`zsieve scan .`) → **v0.1 MVP Milestone**
- [ ] **Phase 7 — Dependency Intelligence (`@zetilace/sieve-intel`):** Offline OSV snapshot importer + local SQLite store + normalized metadata → **v0.2 Part A**
- [ ] **Phase 8 — Vulnerability Reachability (`@zetilace/sieve-reachability`):** Lazy TS Compiler API call-graph + boundary-aware proof chains → **v0.2 Part B**
- [ ] **Phase 9 — Change Impact Engine (`@zetilace/sieve-impact`):** `.d.ts` public API diff + affected call-site mapping → **v0.3 Part A**
- [ ] **Phase 10 — MCP Server & Release (`@zetilace/sieve-mcp`):** Read-only MCP tools, packaging, README, real-world OSS teardown harness, v1.0 checklist → **v0.3 / v1.0 Milestone**

## Session Log
| Date | Phase | Summary | Verification |
| :--- | :--- | :--- | :--- |
| — | — | Initialized empty workspace instructions | Pending Phase 0 |
| 2026-12-19 | Phase 0 | Root configs (`package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `biome.json`, `vitest.config.ts`, `.npmrc`, `.gitignore`), 4 v0.1 package skeletons (`graph`, `analyzer`, `reporter`, `cli`), shared schema contracts in `packages/graph/src/schema`, one schema smoke test. Existing `README.md` kept unchanged. | `pnpm install --frozen-lockfile` exit 0; `pnpm typecheck` exit 0; `pnpm lint` exit 0 (24 files); `pnpm test` exit 0 (1 file / 1 test); `pnpm build` exit 0 (all 4 packages ESM + DTS) |

## Open Decisions / Notes
- Verified environment (Phase 0): Node `v26.15.0`, pnpm `12.30.1` (Android/Termux ARM64).
- Toolchain versions pinned: `typescript 6.0.3`, `tsup 9.0.0`, `@biomejs/biome 2.6.11`, `vitest 5.1.2`, `@types/node 26.6.12`. TypeScript 7.1.2 is latest on registry but `tsup 9` DTS (`rollup-plugin-dts`) requires the classic compiler API that TS 7 removed (and the `@typescript/typescript6` shim fails `tsup`'s default-import load). Revisit TS 7 only after `tsup`/DTS supports it.
- pnpm 12 blocks lifecycle scripts by default and replaced `onlyBuiltDependencies` with `allowBuilds`; `pnpm-workspace.yaml` approves only `esbuild: true` (needed by `tsup`).
- TypeScript 7 removed `baseUrl`; `tsconfig.base.json` uses `paths` relative to the config file. Vitest 5 does not read tsconfig `paths`, so `vitest.config.ts` mirrors workspace aliases to package `src/`.
- Shared schema contracts live in `packages/graph/src/schema/` (exported from `@zetilace/sieve-graph` and `@zetilace/sieve-graph/schema`) to keep the v0.1 workspace at the four packages defined in `docs/ARCHITECTURE.md`.
- Check availability of `node:sqlite` vs `better-sqlite3` when starting Phase 7.
- Verify npm scope `@zetilace/sieve` and GitHub repo `zetilace/sieve` availability before public publishing.
- Note for Phase 1: `fixtures/` is excluded from root `tsconfig.json` includes and from Biome via `files.includes` (`!fixtures`).