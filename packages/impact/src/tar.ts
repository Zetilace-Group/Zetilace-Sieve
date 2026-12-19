import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

import { ImpactInputError } from "./types.js";

const BLOCK_SIZE = 512;
const MAX_EXTRACTED_BYTES = 128 * 1024 * 1024;

export interface ExtractedTarball {
  rootDir: string;
  cleanup: () => void;
}

function readString(buffer: Buffer, start: number, length: number): string {
  const slice = buffer.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString("utf8");
}

function parseOctal(buffer: Buffer, start: number, length: number, field: string): number {
  const slice = buffer.subarray(start, start + length);
  if ((slice[0] ?? 0) & 0x80) {
    let value = 0;
    for (let index = 1; index < slice.length; index += 1) {
      value = value * 256 + (slice[index] ?? 0);
    }
    return value;
  }
  const text = readString(buffer, start, length).trim();
  if (text.length === 0) {
    return 0;
  }
  if (!/^[0-7]+$/.test(text)) {
    throw new ImpactInputError(`Invalid package tarball: malformed ${field} field.`);
  }
  return Number.parseInt(text, 8);
}

function isZeroBlock(buffer: Buffer): boolean {
  for (let index = 0; index < BLOCK_SIZE; index += 1) {
    if ((buffer[index] ?? 0) !== 0) {
      return false;
    }
  }
  return true;
}

function parsePaxPath(data: Buffer): string | undefined {
  const text = data.toString("utf8");
  let offset = 0;
  let result: string | undefined;
  while (offset < text.length) {
    const space = text.indexOf(" ", offset);
    if (space === -1) {
      break;
    }
    const length = Number.parseInt(text.slice(offset, space), 10);
    if (!Number.isSafeInteger(length) || length <= 0) {
      break;
    }
    const record = text.slice(space + 1, offset + length - 1);
    const equals = record.indexOf("=");
    if (equals !== -1) {
      const key = record.slice(0, equals);
      const value = record.slice(equals + 1);
      if (key === "path" && value.length > 0) {
        result = value;
      }
    }
    offset += length;
  }
  return result;
}

function safeRelativePath(raw: string): string | undefined {
  const normalized = raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  const segments = normalized.split("/").filter((segment) => segment.length > 0 && segment !== ".");
  if (segments.length === 0 || segments.some((segment) => segment === "..")) {
    return undefined;
  }
  return segments.join("/");
}

function containsDeclarationFiles(directory: string): boolean {
  try {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) {
          continue;
        }
        if (containsDeclarationFiles(path.join(directory, entry.name))) {
          return true;
        }
      } else if (/\.d\.[cm]?ts$/.test(entry.name)) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function resolveExtractedRoot(tempDir: string): string {
  const packageDir = path.join(tempDir, "package");
  try {
    if (fs.statSync(packageDir).isDirectory()) {
      return packageDir;
    }
  } catch {
    // Fall through to generic detection.
  }
  if (fs.existsSync(path.join(tempDir, "package.json"))) {
    return tempDir;
  }
  const entries = fs.readdirSync(tempDir, { withFileTypes: true });
  const directories = entries.filter((entry) => entry.isDirectory());
  if (directories.length === 1 && directories[0] !== undefined) {
    const only = path.join(tempDir, directories[0].name);
    if (fs.existsSync(path.join(only, "package.json")) || containsDeclarationFiles(only)) {
      return only;
    }
  }
  return tempDir;
}

/**
 * Extracts a `.tgz`/`.tar.gz` package tarball into a private temporary
 * directory. Supports ustar prefix/GNU long names and PAX `path` records, and
 * rejects path traversal or symlink entries.
 */
export function extractPackageTarball(tarPath: string): ExtractedTarball {
  let compressed: Buffer;
  try {
    compressed = fs.readFileSync(tarPath);
  } catch (error) {
    throw new ImpactInputError(
      `Unable to read package tarball ${tarPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  let archive: Buffer;
  try {
    archive = zlib.gunzipSync(compressed);
  } catch (error) {
    throw new ImpactInputError(
      `Invalid package tarball ${tarPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sieve-impact-"));
  const cleanup = (): void => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  };

  try {
    let offset = 0;
    let extractedBytes = 0;
    let pendingLongName: string | undefined;
    let pendingPaxPath: string | undefined;

    while (offset + BLOCK_SIZE <= archive.length) {
      const header = archive.subarray(offset, offset + BLOCK_SIZE);
      if (isZeroBlock(header)) {
        break;
      }
      const size = parseOctal(header, 124, 12, "size");
      if (!Number.isSafeInteger(size) || size < 0) {
        throw new ImpactInputError("Invalid package tarball: negative or malformed entry size.");
      }
      const typeFlag = String.fromCharCode(header[156] ?? 0);
      const dataStart = offset + BLOCK_SIZE;
      const dataEnd = dataStart + size;
      if (dataEnd > archive.length) {
        throw new ImpactInputError("Invalid package tarball: truncated entry data.");
      }
      const data = archive.subarray(dataStart, dataEnd);
      offset = dataStart + Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;

      if (typeFlag === "L") {
        pendingLongName = readString(data, 0, data.length);
        continue;
      }
      if (typeFlag === "x") {
        pendingPaxPath = parsePaxPath(data) ?? pendingPaxPath;
        continue;
      }
      if (typeFlag === "g" || typeFlag === "K") {
        continue;
      }

      const shortName = readString(header, 0, 100);
      const prefix = readString(header, 345, 155);
      const rawName =
        pendingPaxPath ??
        pendingLongName ??
        (prefix.length > 0 ? `${prefix}/${shortName}` : shortName);
      pendingPaxPath = undefined;
      pendingLongName = undefined;

      if (rawName.length === 0 || typeFlag === "1" || typeFlag === "2") {
        continue;
      }
      const relative = safeRelativePath(rawName);
      if (relative === undefined) {
        continue;
      }
      const target = path.resolve(tempDir, relative);
      if (target !== tempDir && !target.startsWith(`${tempDir}${path.sep}`)) {
        throw new ImpactInputError(`Invalid package tarball: unsafe entry path ${relative}.`);
      }

      if (typeFlag === "5") {
        fs.mkdirSync(target, { recursive: true });
        continue;
      }
      if (typeFlag === "0" || typeFlag === "\0") {
        extractedBytes += size;
        if (extractedBytes > MAX_EXTRACTED_BYTES) {
          throw new ImpactInputError("Invalid package tarball: extracted size exceeds 128 MB.");
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, data);
      }
    }

    return { rootDir: resolveExtractedRoot(tempDir), cleanup };
  } catch (error) {
    cleanup();
    if (error instanceof ImpactInputError) {
      throw error;
    }
    throw new ImpactInputError(
      `Invalid package tarball ${tarPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
