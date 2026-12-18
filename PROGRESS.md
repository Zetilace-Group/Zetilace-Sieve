# Progress Tracker — Zetilace Sieve

Update this file at the end of EVERY completed phase. Keep entries factual and concise.

## Status Overview
- **Current Phase:** Phase 1 complete → Phase 2 next (not started)
- **Latest Verified Commit:** *(working tree only — Phase 0–1 not yet committed)*
- **Active Schema Version:** `1.0.0`

## Phase Checklist
- [x] **Phase 0 — Bootstrap:** Monorepo skeleton, `pnpm` workspace, TypeScript strict, Biome, Vitest, `tsup`, root scripts
- [x] **Phase 1 — Fixture Suite:** `node-basic`, `react-vite`, `nextjs-app`, `expo-rn`, `pnpm-monorepo`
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
| 2026-12-19 | Phase 1 | 5 fixture repos under `fixtures/`: `node-basic` (npm lock v3, 22 lock nodes: used `debug` + `finalhandler`, unused `es5-ext`, phantom `ms`, script-only `typescript`, duplicate `debug`/`ms`, `es5-ext` cycle, dynamic `require(pluginName)`, `node:fs`), `react-vite` (pnpm v9, tsconfig `@/*` paths, `React.lazy`, CSS + SVG imports, type-only `dayjs`, unused `lodash-es`, `@vitejs/plugin-react` config plugin, script `tsc`), `nextjs-app` (Yarn Berry v8, App Router `page/layout/route/actions/client-counter/heavy-chart`, Pages Router `legacy.tsx`, `middleware.ts`, `next/dynamic`, `@next/mdx` config plugin), `expo-rn` (bun text JSONC lockfileVersion 2, platform extensions `.ios/.android/.native/.ts`, `app.json` plugins, `babel.config.js` reanimated plugin, `metro.config.js`, `/* @flow */` legacy file), `pnpm-monorepo` (pnpm v9 importers for `apps/web` + `packages/shared`, `workspace:*` link, cross-package import, duplicate `ms@2.0.0` / `ms@2.1.3`). | Ad-hoc validation: 13 JSON files parse; `bun.lock` JSONC parses (16 packages); 28 TS/TSX/JS files parse via esbuild; `legacy-flow.js` rejected by esbuild as intended; 4 YAML files (3 pnpm-lock/pnpm-workspace + `yarn.lock`) parse via Ruby Psych; fixture assertions pass. Root: `pnpm typecheck` exit 0; `pnpm lint` exit 0 (24 files); `pnpm test` exit 0 (1/1); `pnpm build` exit 0 |

## Open Decisions / Notes
- Verified environment (Phase 0): Node `v26.15.0`, pnpm `12.30.1` (Android/Termux ARM64).
- Toolchain versions pinned: `typescript 6.0.3`, `tsup 9.0.0`, `@biomejs/biome 2.6.11`, `vitest 5.1.2`, `@types/node 26.6.12`. TypeScript 7.1.2 is latest on registry but `tsup 9` DTS (`rollup-plugin-dts`) requires the classic compiler API that TS 7 removed (and the `@typescript/typescript6` shim fails `tsup`'s default-import load). Revisit TS 7 only after `tsup`/DTS supports it.
- pnpm 12 blocks lifecycle scripts by default and replaced `onlyBuiltDependencies` with `allowBuilds`; `pnpm-workspace.yaml` approves only `esbuild: true` (needed by `tsup`).
- TypeScript 7 removed `baseUrl`; `tsconfig.base.json` uses `paths` relative to the config file. Vitest 5 does not read tsconfig `paths`, so `vitest.config.ts` mirrors workspace aliases to package `src/`.
- Shared schema contracts live in `packages/graph/src/schema/` (exported from `@zetilace/sieve-graph` and `@zetilace/sieve-graph/schema`) to keep the v0.1 workspace at the four packages defined in `docs/ARCHITECTURE.md`.
- Check availability of `node:sqlite` vs `better-sqlite3` when starting Phase 7.
- Verify npm scope `@zetilace/sieve` and GitHub repo `zetilace/sieve` availability before public publishing.
- Note for Phase 1: `fixtures/` is excluded from root `tsconfig.json` includes and from Biome via `files.includes` (`!fixtures`).
- Phase 1 fixture decisions: lockfiles are trimmed to each fixture's relevant subgraph (platform binaries and some deep transitive edges omitted; registry integrities preserved). `nextjs-app/yarn.lock` is Yarn Berry YAML with deterministic placeholder checksums; `expo-rn/bun.lock` mirrors Bun 1.4.5 text format (`lockfileVersion: 2`). `node-basic` has 2 used deps (`debug`, `finalhandler`) so the duplicate `debug@2.6.9`/`ms@2.0.0` chain coexists with `debug@4.4.3`/`ms@2.1.3`. Details in `fixtures/README.md` → *Format Notes*.
- Phase 2 parsers still need to support: npm lock v3 (and v2/v1 graceful warning), pnpm v9 (`importers`/`packages`/`snapshots`, `link:` workspace entries, peer-suffixed snapshot keys), Yarn Berry v8 YAML (and v1 text), bun text lockfile v2 JSONC.