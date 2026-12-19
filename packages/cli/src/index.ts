#!/usr/bin/env node
/**
 * `@zetilace/sieve` CLI entrypoint (`zsieve`, alias `sieve`).
 *
 * Commands: `scan`, `trace`, `unused`, `report`, `reach`, `impact`, `intel sync`,
 * `intel status`.
 * Exit codes: `0` clean/passed, `1` policy threshold triggered,
 * `2` input/configuration error, `3` unexpected internal error.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { GraphInputError, SCHEMA_VERSION } from "@zetilace/sieve-graph";
import { ImpactInputError } from "@zetilace/sieve-impact";
import { IntelInputError } from "@zetilace/sieve-intel";
import { type ArgsDef, type CommandDef, defineCommand, renderUsage, runCommand } from "citty";

import {
  impactArgs,
  impactCommand,
  intelCommand,
  intelStatusArgs,
  intelStatusCommand,
  intelSyncArgs,
  intelSyncCommand,
  reachArgs,
  reachCommand,
  reportArgs,
  reportCommand,
  scanArgs,
  scanCommand,
  traceArgs,
  traceCommand,
  unusedArgs,
  unusedCommand,
} from "./commands.js";
import { CliInputError, errorMessage } from "./errors.js";
import { parseStrictArgs } from "./parse.js";
import { CLI_VERSION } from "./version.js";

export { SCHEMA_VERSION };

export const CLI_BINARIES = ["zsieve", "sieve"] as const;

export const rootCommand = defineCommand({
  meta: {
    name: "zsieve",
    version: CLI_VERSION,
    description: "Zetilace Sieve — deterministic, local-first dependency intelligence",
  },
  subCommands: {
    scan: scanCommand,
    trace: traceCommand,
    unused: unusedCommand,
    report: reportCommand,
    reach: reachCommand,
    impact: impactCommand,
    intel: intelCommand,
  },
});

function hasHelpFlag(rawArgs: readonly string[]): boolean {
  for (const token of rawArgs) {
    if (token === "--") {
      return false;
    }
    if (token === "--help" || token === "-h") {
      return true;
    }
  }
  return false;
}

function isCittyError(error: unknown): error is Error {
  return (
    error instanceof Error &&
    (error.name === "CLIError" ||
      ("code" in error &&
        typeof (error as { code?: unknown }).code === "string" &&
        (error as { code: string }).code.startsWith("E")))
  );
}

async function printUsage<T extends ArgsDef>(
  command: CommandDef<T>,
  parent?: CommandDef<ArgsDef>,
): Promise<void> {
  const usage = await renderUsage(command, parent as CommandDef<T> | undefined);
  process.stdout.write(`${usage}\n`);
}

async function dispatch(rawArgs: readonly string[]): Promise<number> {
  const [first, ...rest] = rawArgs;
  if (first === undefined || first === "--help" || first === "-h" || first === "help") {
    await printUsage(rootCommand);
    return 0;
  }
  if (first === "--version" || first === "-v") {
    process.stdout.write(`${CLI_VERSION}\n`);
    return 0;
  }

  switch (first) {
    case "scan": {
      if (hasHelpFlag(rest)) {
        await printUsage(scanCommand, rootCommand);
        return 0;
      }
      parseStrictArgs(scanArgs, rest, "scan", { maxPositionals: 1 });
      const { result } = await runCommand(scanCommand, { rawArgs: rest });
      return typeof result === "number" ? result : 0;
    }
    case "trace": {
      if (hasHelpFlag(rest)) {
        await printUsage(traceCommand, rootCommand);
        return 0;
      }
      parseStrictArgs(traceArgs, rest, "trace", { minPositionals: 1, maxPositionals: 1 });
      const { result } = await runCommand(traceCommand, { rawArgs: rest });
      return typeof result === "number" ? result : 0;
    }
    case "unused": {
      if (hasHelpFlag(rest)) {
        await printUsage(unusedCommand, rootCommand);
        return 0;
      }
      parseStrictArgs(unusedArgs, rest, "unused", { maxPositionals: 1 });
      const { result } = await runCommand(unusedCommand, { rawArgs: rest });
      return typeof result === "number" ? result : 0;
    }
    case "report": {
      if (hasHelpFlag(rest)) {
        await printUsage(reportCommand, rootCommand);
        return 0;
      }
      parseStrictArgs(reportArgs, rest, "report", { maxPositionals: 1 });
      const { result } = await runCommand(reportCommand, { rawArgs: rest });
      return typeof result === "number" ? result : 0;
    }
    case "reach": {
      if (hasHelpFlag(rest)) {
        await printUsage(reachCommand, rootCommand);
        return 0;
      }
      parseStrictArgs(reachArgs, rest, "reach", { maxPositionals: 1 });
      const { result } = await runCommand(reachCommand, { rawArgs: rest });
      return typeof result === "number" ? result : 0;
    }
    case "impact": {
      if (hasHelpFlag(rest)) {
        await printUsage(impactCommand, rootCommand);
        return 0;
      }
      parseStrictArgs(impactArgs, rest, "impact", { minPositionals: 3, maxPositionals: 3 });
      const { result } = await runCommand(impactCommand, { rawArgs: rest });
      return typeof result === "number" ? result : 0;
    }
    case "intel": {
      const [subcommand, ...subRest] = rest;
      if (
        subcommand === undefined ||
        subcommand === "--help" ||
        subcommand === "-h" ||
        subcommand === "help"
      ) {
        await printUsage(intelCommand, rootCommand);
        return 0;
      }
      if (subcommand === "sync") {
        if (hasHelpFlag(subRest)) {
          await printUsage(intelSyncCommand, intelCommand);
          return 0;
        }
        parseStrictArgs(intelSyncArgs, subRest, "intel sync", {
          maxPositionals: 0,
          requiredFlags: ["from"],
        });
        const { result } = await runCommand(intelSyncCommand, { rawArgs: subRest });
        return typeof result === "number" ? result : 0;
      }
      if (subcommand === "status") {
        if (hasHelpFlag(subRest)) {
          await printUsage(intelStatusCommand, intelCommand);
          return 0;
        }
        parseStrictArgs(intelStatusArgs, subRest, "intel status", { maxPositionals: 0 });
        const { result } = await runCommand(intelStatusCommand, { rawArgs: subRest });
        return typeof result === "number" ? result : 0;
      }
      throw new CliInputError(
        `Unknown intel subcommand: ${subcommand}. Run \`zsieve intel --help\` for usage.`,
      );
    }
    default:
      throw new CliInputError(`Unknown command: ${first}. Run \`zsieve --help\` for usage.`);
  }
}

/** Runs the CLI with explicit arguments and returns the process exit code. */
export async function main(rawArgs: readonly string[] = process.argv.slice(2)): Promise<number> {
  try {
    return await dispatch(rawArgs);
  } catch (error) {
    if (
      error instanceof CliInputError ||
      error instanceof GraphInputError ||
      error instanceof ImpactInputError ||
      error instanceof IntelInputError ||
      isCittyError(error)
    ) {
      process.stderr.write(`Error: ${errorMessage(error)}\n`);
      return 2;
    }
    process.stderr.write(`Unexpected error: ${errorMessage(error)}\n`);
    return 3;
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
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`Unexpected error: ${errorMessage(error)}\n`);
      process.exitCode = 3;
    },
  );
}
