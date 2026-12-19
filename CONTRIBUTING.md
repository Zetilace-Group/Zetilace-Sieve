# Contributing to Zetilace Sieve

Thank you for contributing to **Zetilace Sieve**. This project prioritizes deterministic proofs, minimal dependencies, and calm engineering over feature sprawl.

## Prerequisites

- **Node.js** `>=22.18.0` (see root `package.json` `engines`)
- **pnpm** `12.30.1` (pinned in root `packageManager`)
- **Git**

## Local Setup & Verification

```bash
git clone https://github.com/Zetilace-Group/Zetilace-Sieve.git
cd sieve
pnpm install --frozen-lockfile

# Full verification suite (run before opening a PR)
pnpm typecheck
pnpm lint
pnpm test
pnpm build

# Dogfooding check with the built CLI
node packages/cli/dist/index.js scan . --offline --format json --out /tmp/sieve-self-scan.json

# MCP package check
pnpm exec vitest run packages/mcp/test/mcp.test.ts
node packages/mcp/dist/index.js --help
node packages/mcp/dist/index.js --version
```

## Non-Negotiable Engineering Invariants

Every pull request MUST preserve these rules (see `AGENTS.md` for full context):

1. **No opaque risk scores.** Report exact states (`USED`, `UNUSED`, `PHANTOM`, `INDETERMINATE`, `REACHABLE`, `UNREACHABLE`) backed by verifiable evidence chains.
2. **Honest uncertainty.** Never guess `"UNUSED"` or `"UNREACHABLE"` when dynamic imports/requires, `eval()`, `new Function()`, missing symbol metadata, or opaque native links are present. Downgrade to `INDETERMINATE` with a diagnostic.
3. **Local-first & zero telemetry.** Never add external network calls, analytics, or source-code upload paths.
4. **Dogfooding / tiny dependency tree.** Justify every new runtime dependency in your PR description. Prefer Node.js built-ins and simple data structures over heavy libraries. Keep the core CLI runtime dependency tree lean; heavy or optional integrations belong in isolated packages.
5. **Byte-identical determinism.** Normalize paths to POSIX relative (`/`), sort arrays canonically per `docs/SCHEMA.md`, and keep timestamps out of structural output in deterministic mode.
6. **Official design system for reports.** Changes to `@zetilace/sieve-reporter` HTML output must adhere strictly to `docs/DESIGN_SYSTEM.md` (*Warm Editorial Minimalism*, zero external CDN/fonts, no drop shadows/gradients, proper HTML escaping).
7. **Target ecosystem boundary.** Contributions stay scoped to TypeScript & JavaScript (Node, React, Next.js, React Native/Expo, monorepos) unless an explicit roadmap RFC expands scope.
8. **MCP isolation & containment.** `@zetilace/sieve-mcp` must remain optional and isolated from `@zetilace/sieve`: the core CLI must never import or depend on MCP or `@modelcontextprotocol/sdk`. MCP tool schemas must stay strict, tools must remain read-only, and every path argument must resolve relative to and inside the configured workspace root with symlink escapes rejected.

## Coding Standards

- **Language:** TypeScript (strict mode, ESM-only, explicit return types on exported functions).
- **Formatting & Linting:** `Biome` (run `pnpm lint` before committing).
- **File naming:** lowercase kebab-case (e.g., `lockfile-pnpm.ts`, `adapter-expo.ts`).
- **Package boundaries:** Keep `packages/graph` and `packages/analyzer` decoupled from CLI/terminal rendering; keep `packages/mcp` isolated from core CLI runtime dependencies; `@modelcontextprotocol/sdk` and `zod` belong only in `packages/mcp`.
- **Schema stability:** Any change to public output structures requires updating `docs/SCHEMA.md` (and bumping `schemaVersion` if breaking).
- **MCP tools:** Use strict object validation, deterministic JSON output with `schemaVersion: "1.0.0"` and no timestamp, read-only annotations, and canonical path validation via `createWorkspaceContext`/`resolveContainedPath`. Add or update tests in `packages/mcp/test/mcp.test.ts`.

## Adding a Framework Adapter or Bug Fix

1. Create or update a minimal fixture inside `fixtures/` reproducing the exact pattern (see `fixtures/README.md`).
2. Write a failing Vitest test asserting the expected `status`, `importKind`, `boundary`, `proof`, and diagnostic records.
3. Implement the minimal fix inside the relevant package (`packages/graph`, `packages/analyzer`, `packages/reachability`, `packages/impact`, `packages/mcp`, etc.).
4. Verify determinism by running the scan twice and checking identical serialized JSON.
5. Update `PROGRESS.md` (for milestone work) and `CHANGELOG.md` under `[Unreleased]` when user-facing behavior changes.

## Commit Message Convention

Use concise Conventional Commits scoped to the affected package:

```text
feat(graph): parse bun.lock text JSONC format
fix(analyzer): tag server route handlers with server boundary
test(expo): add Flow syntax fallback fixture
docs(schema): clarify INDETERMINATE diagnostic codes
feat(mcp): expose read-only sieve_impact tool
```

## Pull Request Checklist

- [ ] Scope is focused and strictly matches a single issue or milestone phase.
- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` pass locally (results included in PR description).
- [ ] Deterministic fixture tests added or updated.
- [ ] No new unjustified runtime dependencies (dogfooding self-scan checked if deps changed).
- [ ] Zero network calls or external CDN assets introduced.
- [ ] MCP changes preserve strict schemas, read-only annotations, deterministic JSON output, and workspace-root path containment.
- [ ] Docs (`README.md`, `docs/SCHEMA.md`, `docs/ARCHITECTURE.md`, `CHANGELOG.md`) updated if contracts or user-facing behavior changed.
