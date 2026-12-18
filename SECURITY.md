# Security Policy — Zetilace Sieve

## Local-First & Privacy Guarantee

**Zetilace Sieve** is designed for teams, security engineers, and institutions whose source code cannot leave local infrastructure:

- Sieve does **not** upload source files, manifests, lockfiles, or dependency trees to any external server.
- Sieve contains **zero** telemetry, crash reporting, or analytics SDKs.
- Sieve **never executes** untrusted target repository code, `postinstall` scripts, `next.config.*` JavaScript, or arbitrary plugins during static analysis. All manifest/config inspection is parsed purely as static data or AST.

## Threat Model & Built-in Mitigations

Because Sieve analyzes arbitrary repositories and produces HTML reports, contributors must guard against these risks:

| Threat Surface | Expected Mitigation |
| :--- | :--- |
| **Stored/Reflected XSS in HTML Reports** | Escape every dynamic value (package name, file path, specifier, diagnostic message) before embedding into `@zetilace/sieve-reporter` HTML output. Zero inline external scripts or CDN assets. |
| **Path Traversal (CLI & MCP)** | Normalize paths strictly to POSIX relative paths and reject MCP requests targeting paths outside the configured workspace root. |
| **Graph / Lockfile DoS** | Use iterative BFS/DFS (never unbounded recursion), enforce depth limits, and cap shortest-path output via `--max-paths`. |
| **Oversized or Malformed Source Files** | Skip files exceeding the configured size guard (default 2 MB) with an explicit `FILE_TOO_LARGE` diagnostic and downgrade affected coverage to `INDETERMINATE`. |
| **False-Negative Security Claims** | Never claim a vulnerability is `UNREACHABLE` or a package is `UNUSED` when dynamic imports/requires, `eval()`, or missing advisory symbol metadata prevent static proof. |

## Reporting a Vulnerability

If you discover a security issue in Zetilace Sieve (for example: XSS in report rendering, path traversal in the MCP server, crash/DoS on crafted lockfiles, or incorrect `UNREACHABLE` proof classification):

- **Do not open a public GitHub issue** for unpatched vulnerabilities.
- Use **GitHub Private Vulnerability Reporting** (Security Advisories) on `github.com/zetilace/sieve` once enabled, or email **`zetilace-hq@gmail.com`** with subject prefix `[SECURITY][Sieve]`.

Please include:
1. Affected package and version (or commit SHA).
2. Minimal reproducible fixture or command.
3. Expected vs actual behavior and potential impact.

## Supported Versions

| Version | Security Fixes |
| :--- | :--- |
| Pre-v0.1 (`main`) | Best-effort prior to initial release |
| `0.1.x` – `0.x` *(upcoming)* | Latest minor release |
| `1.x` *(planned)* | Defined upon v1.0 release |
