# Progress Tracker — Zetilace Sieve

Update this file at the end of EVERY completed phase. Keep entries factual and concise.

## Status Overview
- **Current Phase:** Phase 0 — Not started
- **Latest Verified Commit:** *(none yet)*
- **Active Schema Version:** `1.0.0`

## Phase Checklist
- [ ] **Phase 0 — Bootstrap:** Monorepo skeleton, `pnpm` workspace, TypeScript strict, Biome, Vitest, `tsup`, root scripts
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

## Open Decisions / Notes
- Verify local Node.js LTS & `pnpm` versions in Phase 0.
- Check availability of `node:sqlite` vs `better-sqlite3` when starting Phase 7.
- Verify npm scope `@zetilace/sieve` and GitHub repo `zetilace/sieve` availability before public publishing.