# Contributing to Zetilace Sieve

Thank you for contributing to **Zetilace Sieve**. This project prioritizes deterministic proofs, minimal dependencies, and calm engineering over feature sprawl.

## Prerequisites

- **Node.js** LTS (verify version matches root `package.json` `engines`)
- **pnpm** (matching workspace configuration)
- **Git**

## Local Setup & Verification

```bash
git clone [https://github.com/zetilace/sieve.git](https://github.com/zetilace/sieve.git)
cd sieve
pnpm install

# Full verification suite (run before opening a PR)
pnpm typecheck
pnpm lint
pnpm test
pnpm build

# Dogfooding check once @zetilace/sieve CLI is built
node packages/cli/dist/index.js scan .
```

## Non-Negotiable Engineering Invariants

Every pull request MUST preserve these rules (see `AGENTS.md` for full context):

1. **No opaque risk scores.** Report exact states (`USED`, `UNUSED`, `PHANTOM`, `INDETERMINATE`, `REACHABLE`, `UNREACHABLE`) backed by verifiable evidence chains.
2. **Honest uncertainty.** Never guess `"UNUSED"` or `"UNREACHABLE"` when dynamic imports/requires, `eval()`, `new Function()`, missing symbol metadata, or opaque native links are present. Downgrade to `INDETERMINATE` with a diagnostic.
3. **Local-first & zero telemetry.** Never add external network calls, analytics, or source-code upload paths.
4. **Dogfooding / tiny dependency tree.** Justify every new runtime dependency in your PR description. Prefer Node.js built-ins and simple data structures over heavy libraries.
5. **Byte-identical determinism.** Normalize paths to POSIX relative (`/`), sort arrays canonically per `docs/SCHEMA.md`, and keep timestamps out of structural output in deterministic mode.
6. **Official design system for reports.** Changes to `@zetilace/sieve-reporter` HTML output must adhere strictly to `docs/DESIGN_SYSTEM.md` (*Warm Editorial Minimalism*, zero external CDN/fonts, no drop shadows/gradients, proper HTML escaping).
7. **Target ecosystem boundary.** Contributions stay scoped to TypeScript & JavaScript (Node, React, Next.js, React Native/Expo, monorepos) unless an explicit roadmap RFC expands scope.

## Coding Standards

- **Language:** TypeScript (strict mode, ESM-only, explicit return types on exported functions).
- **Formatting & Linting:** `Biome` (run `pnpm lint` before committing).
- **File naming:** lowercase kebab-case (e.g., `lockfile-pnpm.ts`, `adapter-expo.ts`).
- **Package boundaries:** Keep `packages/graph` and `packages/analyzer` decoupled from CLI/terminal rendering; keep `packages/mcp` isolated from core CLI runtime dependencies.
- **Schema stability:** Any change to public output structures requires updating `docs/SCHEMA.md` (and bumping `schemaVersion` if breaking).

## Adding a Framework Adapter or Bug Fix

1. Create or update a minimal fixture inside `fixtures/` reproducing the exact pattern (see `fixtures/README.md`).
2. Write a failing Vitest test asserting the expected `status`, `importKind`, `boundary`, `proof`, and diagnostic records.
3. Implement the minimal fix inside the relevant package (`packages/graph` or `packages/analyzer`).
4. Verify determinism by running the scan twice and checking identical serialized JSON.
5. Update `PROGRESS.md` (for milestone work) and `CHANGELOG.md` under `[Unreleased]` when user-facing behavior changes.

## Commit Message Convention

Use concise Conventional Commits scoped to the affected package:

```text
feat(graph): parse bun.lock text JSONC format
fix(analyzer): tag server route handlers with server boundary
test(expo): add Flow syntax fallback fixture
docs(schema): clarify INDETERMINATE diagnostic codes
```

## Pull Request Checklist

- [ ] Scope is focused and strictly matches a single issue or milestone phase.
- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` pass locally (results included in PR description).
- [ ] Deterministic fixture tests added or updated.
- [ ] No new unjustified runtime dependencies (dogfooding self-scan checked if deps changed).
- [ ] Zero network calls or external CDN assets introduced.
- [ ] Docs (`docs/SCHEMA.md`, `README.md`, `CHANGELOG.md`) updated if contracts changed.
