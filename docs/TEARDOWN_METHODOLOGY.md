# Research Teardown Methodology — Zetilace Sieve

This template defines how **Zetilace Labs** conducts and publishes reproducible, evidence-backed dependency audits on real-world open-source TypeScript/JavaScript repositories.

**Core Standard (*Open & Accountable*):** Every published percentage must be reproducible by any third party running the exact commit SHAs, Sieve version, and CLI commands listed in the report.

## 1. Repository Selection Criteria

Select **3–5 public open-source repositories** representing distinct TS/JS architectures. Target the following portfolio slots (replace slots with the specific pinned repositories chosen for the study):

| Slot | Architecture | What It Exercises | Candidate / Selected Repo | Pinned Commit SHA | License |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | Next.js App Router app | Server/client boundary tagging, convention routes, `next/dynamic`, config plugins | `<owner>/<repo>` | `<40-char-sha>` | `<SPDX>` |
| 2 | React + Vite SPA | JSX/TSX, `tsconfig` paths, `React.lazy`, CSS/SVG imports | `<owner>/<repo>` | `<40-char-sha>` | `<SPDX>` |
| 3 | React Native / Expo app | Platform extensions, app config plugins, Metro/Babel config, Flow fallback, native autolinking (`INDETERMINATE`) | `<owner>/<repo>` | `<40-char-sha>` | `<SPDX>` |
| 4 | pnpm / Turborepo monorepo | Workspace exclusion, internal links, duplicate transitive versions | `<owner>/<repo>` | `<40-char-sha>` | `<SPDX>` |
| 5 | Node.js CLI or API service | Runtime vs dev/script tool separation, lockfile depth | `<owner>/<repo>` | `<40-char-sha>` | `<SPDX>` |

Requirements for each chosen repo:

- Publicly accessible with an active lockfile (`npm`, `pnpm`, `yarn`, or `bun.lock`). Binary `bun.lockb` repositories are not eligible until the project converts to `bun.lock`.
- Pinned to an **exact commit SHA** (never floating branch names like `main`).
- Record repository URL and license clearly.
- If fewer than 5 repositories are used, state which architecture slots were covered and why the remaining slots were omitted.

## 2. Reproducible Execution Recipe

Run every audit strictly offline and deterministically:

```bash
# Record environment metadata first
node -v
pnpm -v
zsieve --version

# Clone the target at its pinned commit SHA
git clone <repo-url> target-repo
cd target-repo
git checkout <pinned-commit-sha>

# v0.1 deterministic scan and editorial report
zsieve scan . --offline --format json --out ../out/<repo>.json
zsieve report . --offline --theme light --title "<Repo Name> — Dependency Audit" --out ../out/<repo>.html

# v0.2 offline vulnerability intelligence + reachability (store the snapshot date/identifier)
zsieve intel sync --from ../osv-snapshots/<snapshot-id> --cache-dir ../cache/<snapshot-id>
zsieve reach . --offline --cache-dir ../cache/<snapshot-id> --format json --out ../out/<repo>-reach.json

# v0.3 change impact (optional: when auditing a pinned dependency upgrade)
zsieve impact <package> <from-surface> <to-surface> --dir . --offline --format json --out ../out/<repo>-impact.json
```

Optional MCP reproduction: start `zsieve-mcp --root "$PWD"` and call `sieve_scan` with `{ "path": ".", "offline": true }` to obtain the same `schemaVersion: "1.0.0"` report envelope through the MCP interface. Direct CLI commands above remain the canonical publication recipe.

Store the pinned OSV snapshot identifier/date when publishing v0.2 reachability numbers. All outputs must be archived exactly as generated; do not hand-edit JSON counts.

## 3. Mandatory Manual Verification (Anti-False-Positive Gate)

Before publishing any teardown claim:

1. Manually inspect **100%** of reported `PHANTOM` packages (or a random sample of 20 if larger).
2. Manually inspect **100%** of reported `UNUSED` packages (verify they are not invoked via hidden scripts, bundler plugins, side-effect imports, or native linking).
3. For v0.2 `UNREACHABLE` advisories, verify at least 10 proof claims by hand against the upstream advisory description and target source files.
4. For v0.3 impact records, verify at least 10 affected call sites by hand against the actual baseline and target declarations.
5. Classify any Sieve mistake explicitly in the article as a **Tool Limitation / False Positive** and open a corresponding fixture regression test in `fixtures/`. Never hide errors to inflate numbers.

## 4. Reporting Table Template

| Repository | Commit SHA | Adapter(s) | Lockfile | Declared Direct | Transitive | Effective Used | Unused (Verified) | Phantom (Verified) | Indeterminate | Duplicates | Cycles |
| :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `<repo-1>` | `<sha>` | `next` | `pnpm` | — | — | — | — | — | — | — | — |
| `<repo-2>` | `<sha>` | `react` | `npm` | — | — | — | — | — | — | — | — |
| `<repo-3>` | `<sha>` | `expo` | `bun` | — | — | — | — | — | — | — | — |
| `<repo-4>` | `<sha>` | `node` | `pnpm` | — | — | — | — | — | — | — | — |
| `<repo-5>` | `<sha>` | `node` | `npm` | — | — | — | — | — | — | — | — |

For v0.2 teardowns, add a second table: `Advisory Count`, `REACHABLE`, `UNREACHABLE (Verified)`, `INDETERMINATE`, and `OSV Snapshot Date`.

For v0.3 teardowns, add a third table: `Package`, `From → To`, `Removed`, `Signature Changed`, `Type Incompatible`, `Added`, and `Impacted Call Sites (Verified)`.

## 5. Publication Checklist

- [ ] Exact commit SHAs, Sieve version, Node.js version, OSV snapshot identifier (for v0.2), and command flags disclosed.
- [ ] All `INDETERMINATE` counts published side-by-side with `UNUSED` / `UNREACHABLE` counts (never omitted).
- [ ] Observed Sieve false positives disclosed honestly with links to opened GitHub issues/PRs.
- [ ] Visual charts and standalone HTML snapshots follow `docs/DESIGN_SYSTEM.md` (*Warm Editorial Minimalism*: `#FAF9F5`, `#F3F0EA`, `#191919`, `#5C5A55`, `#E5E0D8`, `#D97757`, `#141413`).
- [ ] Companion JSON outputs archived alongside the article so readers can audit every claim.
- [ ] Published under **Zetilace Labs** with neutral, technical, non-sensational language (no shaming maintainers of analyzed repositories).
