import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

interface PackageManifest {
  version?: unknown;
}

function readCliVersion(): string {
  const manifest = require("../package.json") as PackageManifest;
  if (typeof manifest.version !== "string" || manifest.version.length === 0) {
    throw new Error("Unable to read the CLI version from package.json.");
  }
  return manifest.version;
}

export const CLI_VERSION = readCliVersion();
