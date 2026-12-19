import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

interface PackageManifest {
  version?: unknown;
}

function readMcpVersion(): string {
  const manifest = require("../package.json") as PackageManifest;
  if (typeof manifest.version !== "string" || manifest.version.length === 0) {
    throw new Error("Unable to read the MCP server version from package.json.");
  }
  return manifest.version;
}

export const MCP_VERSION = readMcpVersion();
