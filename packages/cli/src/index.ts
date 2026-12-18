#!/usr/bin/env node
/**
 * `@zetilace/sieve` CLI entrypoint (`zsieve`, alias `sieve`).
 *
 * Command wiring (`scan`, `trace`, `unused`, `report`) and exit codes land in
 * Phase 6. This Phase 0 skeleton only pins the binary surface.
 */
export { SCHEMA_VERSION } from "@zetilace/sieve-graph";

export const CLI_BINARIES = ["zsieve", "sieve"] as const;
