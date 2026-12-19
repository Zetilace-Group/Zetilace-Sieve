import { type ArgsDef, parseArgs } from "citty";

import { CliInputError } from "./errors.js";

function camelize(value: string): string {
  return value.replace(/-([a-z0-9])/g, (_, character: string) => character.toUpperCase());
}

function kebabize(value: string): string {
  return value.replace(/[A-Z]/g, (character) => `-${character.toLowerCase()}`);
}

function knownFlagNames(argsDef: ArgsDef): Set<string> {
  const names = new Set<string>();
  for (const key of Object.keys(argsDef)) {
    names.add(key);
    names.add(kebabize(key));
    names.add(camelize(key));
  }
  return names;
}

function isValueFlag(key: string, argsDef: ArgsDef): boolean {
  const def = argsDef[key] ?? argsDef[kebabize(key)] ?? argsDef[camelize(key)];
  return def?.type === "string" || def?.type === "enum";
}

export interface StrictParseRequirements {
  /** Maximum number of positional arguments accepted (default unlimited). */
  maxPositionals?: number;
  /** Minimum number of positional arguments required (default 0). */
  minPositionals?: number;
  /** Long flag names (without `--`) that must be provided. */
  requiredFlags?: readonly string[];
}

/**
 * Rejects unknown flags and surplus positional arguments before delegating
 * value parsing and enum validation to `citty`.
 */
export function parseStrictArgs<const T extends ArgsDef>(
  argsDef: T,
  rawArgs: readonly string[],
  commandName: string,
  requirements: StrictParseRequirements = {},
): ReturnType<typeof parseArgs<T>> {
  const known = knownFlagNames(argsDef);
  const seenFlags = new Set<string>();
  let positionals = 0;
  let afterDoubleDash = false;
  let expectingValue = false;
  let previousValueFlag = "";

  for (let index = 0; index < rawArgs.length; index += 1) {
    const token = rawArgs[index] ?? "";
    if (afterDoubleDash) {
      positionals += 1;
      continue;
    }
    if (expectingValue) {
      expectingValue = false;
      if (token.startsWith("-") && token.length > 1) {
        throw new CliInputError(`Missing value for option ${previousValueFlag} (${commandName}).`);
      }
      continue;
    }
    if (token === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (token.startsWith("--")) {
      const body = token.slice(2);
      const equalsIndex = body.indexOf("=");
      const name = equalsIndex === -1 ? body : body.slice(0, equalsIndex);
      const negated = name.startsWith("no-") ? name.slice(3) : undefined;
      const lookup = negated ?? name;
      if (!known.has(lookup)) {
        throw new CliInputError(`Unknown option for ${commandName}: --${name}`);
      }
      if (negated === undefined) {
        seenFlags.add(lookup);
      }
      if (equalsIndex === -1 && negated === undefined && isValueFlag(name, argsDef)) {
        expectingValue = true;
        previousValueFlag = `--${name}`;
      }
      continue;
    }
    if (token.startsWith("-") && token.length > 1) {
      throw new CliInputError(`Unknown option for ${commandName}: ${token}`);
    }
    positionals += 1;
  }

  if (expectingValue) {
    throw new CliInputError(`Missing value for option ${previousValueFlag} (${commandName}).`);
  }
  for (const required of requirements.requiredFlags ?? []) {
    if (!seenFlags.has(required)) {
      throw new CliInputError(`Missing required option --${required} for ${commandName}.`);
    }
  }
  if (requirements.minPositionals !== undefined && positionals < requirements.minPositionals) {
    throw new CliInputError(`Missing required argument for ${commandName}.`);
  }
  if (requirements.maxPositionals !== undefined && positionals > requirements.maxPositionals) {
    throw new CliInputError(
      `Too many positional arguments for ${commandName}: expected at most ${requirements.maxPositionals}.`,
    );
  }

  return parseArgs([...rawArgs], argsDef);
}
