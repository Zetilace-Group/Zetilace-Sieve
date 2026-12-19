# Security Policy — Zetilace Sieve

## Local-First & Privacy Guarantee

**Zetilace Sieve** is designed for teams, security engineers, and institutions whose source code cannot leave local infrastructure:

- Sieve does **not** upload source files, manifests, lockfiles, or dependency trees to any external server.
- Sieve contains **zero** telemetry, crash reporting, or analytics SDKs.
- Sieve **never executes** untrusted target repository code, `postinstall` scripts, `next.config.*` JavaScript, or arbitrary plugins during static analysis. All manifest/config inspection is parsed purely as static data or AST.
- Intel snapshots are imported only from explicit local paths (`zsieve intel sync --from <path>`); no automatic vulnerability feed download exists.

## Threat Model & Built-in Mitigations

Because Sieve analyzes arbitrary repositories and produces HTML reports, contributors must guard against these risks:

| Threat Surface | Expected Mitigation |
| :--- | :--- |
| **Stored/Reflected XSS in HTML Reports** | Escape every dynamic value (package name, file path, specifier, diagnostic message) before embedding into `@zetilace/sieve-reporter` HTML output. Zero inline external scripts or CDN assets. |
| **Path Traversal (CLI & MCP)** | Normalize paths strictly to POSIX relative paths and reject MCP requests targeting paths outside the configured workspace root. MCP resolves `--root` / `SIEVE_MCP_ROOT` to a canonical real path and rejects absolute paths, `..` segments, missing paths, and symlink escapes. |
| **MCP Overreach / Mutation** | MCP tools are read-only by annotation (`readOnlyHint: true`, `destructiveHint: false`), use strict Zod schemas rejecting unknown keys, and never write files, install packages, or execute repository code. |
| **Graph / Lockfile DoS** | Use iterative BFS/DFS (never unbounded recursion), enforce depth limits, and cap shortest-path output via `--max-paths`. |
| **Oversized or Malformed Source Files** | Skip files exceeding the configured size guard (default 2 MB) with an explicit `FILE_TOO_LARGE` diagnostic and downgrade affected coverage to `INDETERMINATE`. |
| **False-Negative Security Claims** | Never claim a vulnerability is `UNREACHABLE` or a package is `UNUSED` when dynamic imports/requires, `eval()`, or missing advisory symbol metadata prevent static proof. |
| **Dependency Bloat / Supply Chain** | Keep the core CLI runtime dependency tree minimal; isolate optional integrations such as `@zetilace/sieve-mcp` (`@modelcontextprotocol/sdk`, `zod`) so they are not in the core CLI closure. |

## Reporting a Vulnerability

If you discover a security issue in Zetilace Sieve (for example: XSS in report rendering, path traversal in the MCP server, crash/DoS on crafted lockfiles, or incorrect `UNREACHABLE` proof classification):

- **Do not open a public GitHub issue** for unpatched vulnerabilities.
- Use **GitHub Private Vulnerability Reporting** (Security Advisories) on `github.com/Zetilace-Group/Zetilace-Sieve`, or email **`zetilace-hq@gmail.com`** with subject prefix `[SECURITY][Sieve]`.

Please include:
1. Affected package and version (or commit SHA).
2. Minimal reproducible fixture or command.
3. Expected vs actual behavior and potential impact.

## Supported Versions

| Version | Security Fixes |
| :--- | :--- |
| `main` (pre-release, v0.3 / v1.0 readiness) | Best-effort prior to initial public release |
| `0.1.x` – `0.3.x` *(upcoming)* | Latest minor release |
| `1.x` *(planned)* | Defined upon v1.0 release |
