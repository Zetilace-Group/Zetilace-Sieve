import { isBuiltin } from "node:module";

const PACKAGE_SEGMENT = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

/**
 * True for `node:*` specifiers and bare Node.js built-in module names
 * (including subpaths such as `fs/promises`).
 */
export function isNodeBuiltin(specifier: string): boolean {
  if (specifier.startsWith("node:")) {
    return true;
  }
  return isBuiltin(specifier);
}

/**
 * Extracts the npm package name from a bare import specifier.
 *
 * - `@scope/pkg/sub/path` -> `@scope/pkg`
 * - `lodash/debounce` -> `lodash`
 * - relative paths, `#imports`, `node:*`, and path-alias-looking identifiers
 *   such as `@/lib/format` or `~foo` return `undefined`.
 */
export function packageNameFromSpecifier(specifier: string): string | undefined {
  if (specifier.length === 0) {
    return undefined;
  }
  if (
    specifier.startsWith(".") ||
    specifier.startsWith("/") ||
    specifier.startsWith("#") ||
    specifier.startsWith("node:")
  ) {
    return undefined;
  }
  if (specifier.startsWith("@")) {
    const [scopeSegment = "", nameSegment = ""] = specifier.split("/");
    const scope = scopeSegment.slice(1);
    if (!PACKAGE_SEGMENT.test(scope) || !PACKAGE_SEGMENT.test(nameSegment)) {
      return undefined;
    }
    return `@${scope}/${nameSegment}`;
  }
  const [first = ""] = specifier.split("/");
  return PACKAGE_SEGMENT.test(first) ? first : undefined;
}

export function isRelativeOrAbsoluteSpecifier(specifier: string): boolean {
  return (
    specifier === "." ||
    specifier === ".." ||
    specifier.startsWith("./") ||
    specifier.startsWith("../") ||
    specifier.startsWith("/")
  );
}
