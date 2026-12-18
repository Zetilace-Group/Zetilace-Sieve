# Research Teardown Methodology — Zetilace Sieve

This template defines how **Zetilace Labs** conducts and publishes reproducible, evidence-backed dependency audits on real-world open-source TypeScript/JavaScript repositories.

**Core Standard (*Open & Accountable*):** Every published percentage must be reproducible by any third party running the exact commit SHAs, Sieve version, and CLI commands listed in the report.

## 1. Repository Selection Criteria

Select **3–5 public open-source repositories** representing distinct TS/JS architectures:

- **1× Next.js App Router app** (tests server/client boundary tagging & convention routes)
- **1× React + Vite SPA** (tests JSX/TSX, `tsconfig` paths, and lazy imports)
- **1× React Native / Expo app** (tests platform extensions, config plugins, autolinking, and Flow fallback — e.g., *Zetilace Gallery* as an internal benchmark plus 1 external OSS repo)
- **1× pnpm/Turborepo monorepo** (tests workspace exclusion & duplicate transitive resolution)
- **1× Node.js CLI/API service** (tests runtime vs dev/script tool separation)

Requirements for each chosen repo:
- Publicly accessible with an active lockfile (`npm`, `pnpm`, `yarn`, or `bun.lock`).
- Pinned to an **exact commit SHA** (never floating branch names like `main`).
- Record license and repo URL clearly.

## 2. Reproducible Execution Recipe

Run every audit strictly offline and deterministically:

```bash
# Record environment metadata first
node -v
pnpm -v
zsieve --version

# Clone target at pinned commit SHA
git clone <repo-url> target-repo
cd target-repo
git checkout <pinned-commit-sha>

# Run v0.1 deterministic scan
zsieve scan . --offline --deterministic --format json --out ../out/<repo>.json
zsieve report . --theme light --title "<Repo Name> — Dependency Audit" --out ../out/<repo>.html

# (v0.2 only) Run reachability against a pinned local OSV snapshot date
zsieve reach . --offline --format json --out ../out/<repo>-reach.json
```

Store the pinned OSV snapshot identifier/date when publishing v0.2 reachability numbers.

## 3. Mandatory Manual Verification (Anti-False-Positive Gate)

Before publishing any teardown claim:

1. Manually inspect **100%** of reported `PHANTOM` packages (or a random sample of 20 if larger).
2. Manually inspect **100%** of reported `UNUSED` packages (verify they are not invoked via hidden scripts, bundler plugins, side-effect imports, or native linking).
3. For v0.2 `UNREACHABLE` advisories, verify at least 10 proof claims by hand against the upstream advisory description and target source files.
4. Classify any Sieve mistake explicitly in the article as a **Tool Limitation / False Positive** and open a corresponding fixture regression test in `fixtures/`. Never hide errors to inflate numbers.

## 4. Reporting Table Template

| Repository | Commit SHA | Adapter(s) | Lockfile | Declared Direct | Transitive | Effective Used | Unused (Verified) | Phantom (Verified) | Indeterminate | Duplicates | Cycles |
| :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `<repo-1>` | `<sha>` | `next` | `pnpm` | — | — | — | — | — | — | — | — |
| `<repo-2>` | `<sha>` | `react` | `npm` | — | — | — | — | — | — | — | — |
| `<repo-3>` | `<sha>` | `expo` | `bun` | — | — | — | — | — | — | — | — |

*(For v0.2 teardowns, add a second table: `Advisory Count`, `REACHABLE`, `UNREACHABLE (Verified)`, `INDETERMINATE`, and `OSV Snapshot Date`.)*

## 5. Publication Checklist

- [ ] Exact commit SHAs, Sieve version, Node.js version, and command flags disclosed.
- [ ] All `INDETERMINATE` counts published side-by-side with `UNUSED` / `UNREACHABLE` counts (never omitted).
- [ ] Observed Sieve false positives disclosed honestly with links to opened GitHub issues/PRs.
- [ ] Visual charts and standalone HTML snapshots follow `docs/DESIGN_SYSTEM.md` (*Warm Editorial Minimalism*: `#FAF9F5`, `#F3F0EA`, `#191919`, `#5C5A55`, `#E5E0D8`, `#D97757`, `#141413`).
- [ ] Companion JSON outputs archived alongside the article so readers can audit every claim.
- [ ] Published under **Zetilace Labs** with neutral, technical, non-sensational language (no shaming maintainers of analyzed repositories).
