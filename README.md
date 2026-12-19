# Zetilace Sieve

> **From declared packages to proven reachability.**  
> Deterministic, local-first software dependency intelligence for the TypeScript & JavaScript ecosystem — built by **Zetilace** (*Labs × Systems*).

[![Status: Pre-v0.1 Blueprint](https://img.shields.io/badge/status-pre--v0.1_blueprint-D97757?style=flat-square)](#roadmap)
[![Ecosystem: TypeScript / JS](https://img.shields.io/badge/ecosystem-TS_%2F_JS-191919?style=flat-square)](#supported-ecosystems--lockfiles)
[![Mode: Local-First & Offline](https://img.shields.io/badge/mode-local--first_%2F_offline-5C5A55?style=flat-square)](#privacy--offline-guarantee)

---

## Why Sieve Exists

Reading `package.json` or running a flat vulnerability scanner rarely tells engineers the truth about a codebase. **Zetilace Sieve** maps the full dependency graph and inspects real AST usage so every finding is backed by verifiable evidence instead of opaque risk scores.

Sieve is built to answer six concrete questions:

1. Is each declared package **actually used**? *(v0.1)*
2. **Which files and lines** depend on each package? *(v0.1)*
3. How do **transitive dependencies**, cycles, and duplicate versions shape the graph? *(v0.1)*
4. Can a known vulnerability **actually reach application code** from real entry points? *(v0.2)*
5. If a dependency changes version, **which components are impacted**? *(v0.3)*
6. Does a version bump introduce **API compatibility risks**? *(v0.3)*

## Declared vs Effective Model

Every package in a workspace is classified with explicit proof strength:

| Status | Meaning |
| :--- | :--- |
| `USED` | Proven referenced by static import, re-export, `require()`, JSX runtime, or static dynamic `import()` |
| `CONFIG_OR_PLUGIN` | Referenced via framework config, Expo plugins, Babel/Metro config, or `package.json` scripts |
| `INTERNAL_WORKSPACE` | Belongs to the same monorepo — never misreported as an external npm dependency |
| `UNUSED` | Declared in manifest with zero proven references and no dynamic ambiguity touching it |
| `PHANTOM` | Imported directly in source code without being declared in that workspace's `package.json` |
| `INDETERMINATE` | Touched by dynamic constructs (`import(expr)`, `require(expr)`, `eval()`, opaque native linking) — Sieve refuses to guess |

## Supported Ecosystems & Lockfiles

- **Targets:** Node.js, React (Vite/SPA), Next.js (App & Pages Router, with `"use client"` / `"use server"` boundary tagging), React Native & Expo (platform extensions, config plugins, Flow syntax fallback), and monorepos.
- **Lockfiles:** `package-lock.json` (v2/v3; partial warning on v1), `pnpm-lock.yaml` (v6/v9), `yarn.lock` (Classic v1 & Berry YAML), and `bun.lock` (text JSONC). Binary `bun.lockb` emits an explicit guidance error.

## Quickstart *(Available upon v0.1 Release)*

> Note: This repository is currently in active pre-v0.1 development. Once `@zetilace/sieve` is built locally or published:

```bash
# Install globally or run via pnpm/npx
pnpm add -D @zetilace/sieve

# Run a deterministic local scan
zsieve scan .

# Inspect transitive chains and code usages for a specific package
zsieve trace lodash --max-paths 5

# List unused, phantom, and indeterminate packages (CI-friendly)
zsieve unused . --fail-on-unused

# Generate a standalone offline editorial HTML report (print-to-PDF ready)
zsieve report . --out sieve-report.html --theme light

# Import an offline OSV snapshot and prove vulnerability reachability
zsieve intel sync --from osv-snapshot/ --cache-dir .sieve
zsieve reach . --cache-dir .sieve --format json

# Compare two local package API surfaces and map affected call sites
zsieve impact report-kit fixtures/impact-dts/from fixtures/impact-dts/to --dir fixtures/impact-dts/app
```

### CLI Commands

| Command | Milestone | Purpose |
| :--- | :---: | :--- |
| `zsieve scan [dir]` | v0.1 | Full graph + usage scan (`--format text\|json\|sarif\|html`, `--adapter`, `--cache-dir`, `--offline`, `--fail-on`, `--deterministic`) |
| `zsieve trace <pkg>` | v0.1 | Shortest transitive paths and direct code usages (`--workspace`, `--max-paths`, `--format`) |
| `zsieve unused [dir]` | v0.1 | Focused list of `UNUSED`, `PHANTOM`, and `INDETERMINATE` dependencies |
| `zsieve report [dir]` | v0.1 | Standalone offline HTML report styled in Zetilace *Warm Editorial Minimalism* |
| `zsieve intel sync` / `status` | v0.2 | Import and inspect offline OSV snapshots in a local SQLite cache |
| `zsieve reach [dir]` | v0.2 | Boundary-aware call-graph vulnerability reachability proofs (`--advisory`, `--cache-dir`, `--format text\|json\|sarif\|html`, `--out`) |
| `zsieve impact <pkg> <from> <to>` | v0.3 | `.d.ts` public API surface diff mapped to affected repo call sites (`--dir`, `--format text\|json\|html`, `--out`, `--adapter`, `--offline`, `--no-color`) |

Both `zsieve` and `sieve` are exposed as CLI binaries (`zsieve` avoids collisions with RFC 5228 mail-filter tooling).

### Exit Codes

- `0` — Completed cleanly and passed policy threshold.
- `1` — Completed cleanly; `--fail-on` / `--fail-on-unused` policy triggered.
- `2` — Invalid input, missing manifest, or unsupported binary lockfile.
- `3` — Unexpected internal runtime error.

## Privacy & Offline Guarantee

- **Zero telemetry.** Sieve never collects analytics or phone-home metrics.
- **Zero code upload.** Manifests, lockfiles, and source files stay on your machine or CI runner.
- **Offline HTML reports.** Reports contain zero external CDN requests, fonts, or third-party scripts.
- **Deterministic output.** Identical inputs produce byte-identical JSON (`schemaVersion: "1.0.0"`), excluding explicit timestamps.

## Monorepo Architecture

```text
sieve/
├── packages/
│   ├── graph/          # @zetilace/sieve-graph — manifests, lockfiles & graph engine
│   ├── analyzer/       # @zetilace/sieve-analyzer — AST, module resolution & adapters
│   ├── intel/          # @zetilace/sieve-intel — offline OSV SQLite store (v0.2)
│   ├── reachability/   # @zetilace/sieve-reachability — lazy TS call-graph (v0.2)
│   ├── impact/         # @zetilace/sieve-impact — .d.ts API diff engine (v0.3)
│   ├── reporter/       # @zetilace/sieve-reporter — JSON, SARIF & editorial HTML
│   ├── cli/            # @zetilace/sieve — thin CLI entrypoint (zsieve / sieve)
│   └── mcp/            # @zetilace/sieve-mcp — optional read-only MCP server (v0.3)
├── fixtures/           # Deterministic test repositories
└── docs/               # Specifications, schema, architecture & design tokens
```

## Local Development

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm build

# Dogfooding: scan Sieve's own repository once CLI is built
node packages/cli/dist/index.js scan .
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for invariants and contribution guidelines.

## Roadmap

- **v0.1 (MVP):** Graph Engine, AST Code Usage Analyzer, 4 framework adapters, JSON/SARIF/HTML editorial reporter, CLI, and self-scan dogfooding.
- **v0.2:** Offline OSV intelligence (`@zetilace/sieve-intel`) and lazy TS call-graph reachability (`@zetilace/sieve-reachability`).
- **v0.3:** `.d.ts` Change Impact Engine (`@zetilace/sieve-impact`) and read-only MCP server (`@zetilace/sieve-mcp`) for AI coding agents.
- **v1.0:** Hardened fixtures, published open-source teardown benchmarks, and stable schema `1.0.0`.

## Engineering Philosophy & Contact

Built under **Zetilace** — *From First Logic to Infinite Scale.*

- **First-Principles Clarity** — verifiable evidence over black-box scores.
- **Quiet Craftsmanship** — tiny runtime dependency tree, calm output, zero bloat.
- **Built for Compounding Scale** — clean schema contracts ready for CI and AI agents.
- **Open & Accountable** — honest `INDETERMINATE` reporting and reproducible methods.

Website: [zetilace.vercel.app](https://zetilace.vercel.app/) · GitHub: [@zetilace](https://github.com/zetilace) · LinkedIn: [Zetilace](https://linkedin.com/company/zetilace) · Email: `zetilace-hq@gmail.com`

## License

See [LICENSE](LICENSE) for full license terms.
