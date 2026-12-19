#!/usr/bin/env node
/**
 * Optional read-only MCP server for Zetilace Sieve (`@zetilace/sieve-mcp`).
 *
 * Exposes `sieve_scan`, `sieve_trace`, `sieve_unused`, `sieve_reachability`,
 * and `sieve_impact` over MCP stdio. Never imported by the core CLI.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { startSieveMcpServer } from "./server.js";
import { MCP_VERSION } from "./version.js";

export type {
  ImpactInput,
  ReachabilityInput,
  ScanInput,
  SieveToolName,
  TraceInput,
  UnusedInput,
} from "./schemas.js";
export {
  impactInputSchema,
  isSieveToolName,
  READ_ONLY_ANNOTATIONS,
  reachabilityInputSchema,
  scanInputSchema,
  TOOL_NAMES,
  traceInputSchema,
  unusedInputSchema,
} from "./schemas.js";
export {
  type CreateSieveMcpServerOptions,
  createSieveMcpServer,
  type SieveMcpServerHandle,
  startSieveMcpServer,
} from "./server.js";
export { executeSieveTool } from "./tools.js";
export { MCP_VERSION } from "./version.js";
export {
  createWorkspaceContext,
  McpInputError,
  resolveContainedPath,
  type WorkspaceContext,
} from "./workspace.js";

interface McpCliOptions {
  rootDir?: string;
  help: boolean;
  version: boolean;
}

function parseMcpCliArgs(rawArgs: readonly string[]): McpCliOptions {
  let rootDir: string | undefined;
  let help = false;
  let version = false;
  for (let index = 0; index < rawArgs.length; index += 1) {
    const arg = rawArgs[index] ?? "";
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--version" || arg === "-v") {
      version = true;
      continue;
    }
    if (arg === "--root") {
      const value = rawArgs[index + 1];
      if (value === undefined || value.length === 0 || value.startsWith("-")) {
        throw new Error("Missing value for --root.");
      }
      rootDir = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("--root=")) {
      const value = arg.slice("--root=".length);
      if (value.length === 0) {
        throw new Error("Missing value for --root.");
      }
      rootDir = value;
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }
  return { ...(rootDir !== undefined ? { rootDir } : {}), help, version };
}

function helpText(): string {
  return [
    "Zetilace Sieve MCP Server",
    "",
    "Usage: zsieve-mcp [--root <workspace-root>] [--help] [--version]",
    "",
    "Options:",
    "  --root <dir>   Workspace root that all tool paths must stay within",
    "  --help, -h     Show this help",
    "  --version, -v  Show server version",
    "",
    "Environment:",
    "  SIEVE_MCP_ROOT  Default configured workspace root (fallback: current directory)",
    "",
    "Tools: sieve_scan, sieve_trace, sieve_unused, sieve_reachability, sieve_impact",
  ].join("\n");
}

/** Runs the MCP server binary and returns its process exit code. */
export async function runMcpCli(
  rawArgs: readonly string[] = process.argv.slice(2),
): Promise<number> {
  try {
    const options = parseMcpCliArgs(rawArgs);
    if (options.help) {
      process.stdout.write(`${helpText()}\n`);
      return 0;
    }
    if (options.version) {
      process.stdout.write(`${MCP_VERSION}\n`);
      return 0;
    }
    await startSieveMcpServer({
      ...(options.rootDir !== undefined ? { workspaceRoot: options.rootDir } : {}),
    });
    return 0;
  } catch (error) {
    process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }
  try {
    return fs.realpathSync(path.resolve(entry)) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(entry) === fileURLToPath(import.meta.url);
  }
}

if (isDirectExecution()) {
  runMcpCli().then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(
        `Unexpected error: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      process.exitCode = 3;
    },
  );
}
