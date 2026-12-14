/**
 * Local file storage for videos, signature packages, encrypted packages,
 * key backups and certificate material.
 *
 * Rules enforced here:
 *  - every stored path is *relative* to the storage root, so the whole data
 *    directory can be moved or backed up without breaking the database;
 *  - all resolved paths are re-checked against the storage root, which makes
 *    path traversal (`..\..\..\windows\system32`) impossible even if a
 *    database value were tampered with;
 *  - upload filenames are sanitised and prefixed with a random id, so two
 *    uploads can never collide or overwrite each other;
 *  - nothing is ever served as a static file: media is only streamed through
 *    authenticated API endpoints that verify ownership.
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { PATHS } from "./config";
import { badRequest, notFound } from "./errors";

/** Absolute path of the storage root. */
export const STORAGE_ROOT = PATHS.storage;

/** Turns an absolute path into the storage-relative form stored in SQLite. */
export function toRelative(absolute: string): string {
  const rel = path.relative(STORAGE_ROOT, path.resolve(absolute));
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw badRequest("Refusing to store a path outside the application data directory.");
  }
  return rel.split(path.sep).join("/");
}

/** Resolves a storage-relative path, refusing anything that escapes the root. */
export function toAbsolute(relative: string): string {
  if (!relative) throw notFound("Storage path is empty.");
  const normalized = relative.split("/").join(path.sep);
  const absolute = path.resolve(STORAGE_ROOT, normalized);
  const rootWithSep = STORAGE_ROOT.endsWith(path.sep) ? STORAGE_ROOT : STORAGE_ROOT + path.sep;
  if (absolute !== STORAGE_ROOT && !absolute.startsWith(rootWithSep)) {
    throw badRequest("Invalid storage path.");
  }
  return absolute;
}

/** Filesystem-safe name (Windows-hostile characters removed). */
export function sanitizeFilename(name: string, fallback = "file"): string {
  const base = path.basename(name || "").trim();
  const cleaned = base
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i, "_$1$2")
    .replace(/[. ]+$/, "")
    .slice(0, 180);
  return cleaned.length > 0 ? cleaned : fallback;
}

/** Random file name with an extension (lower-case, dotless input). */
export function randomFileName(extension: string, prefix = ""): string {
  const ext = extension.replace(/^\./, "").replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
  const id = crypto.randomBytes(12).toString("hex");
  const safePrefix = sanitizeFilename(prefix, "").replace(/[^a-z0-9_-]/gi, "_");
  return `${safePrefix ? `${safePrefix}-` : ""}${id}.${ext}`;
}

/** Ensures a directory exists. */
export async function ensureDir(dir: string): Promise<string> {
  await fsp.mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Moves an uploaded temp file into its permanent location.
 * Returns the storage-relative path.
 */
export async function commitUpload(
  tempPath: string,
  destinationDir: string,
  preferredName: string
): Promise<{ relativePath: string; fileName: string }> {
  await ensureDir(destinationDir);
  const fileName = randomFileName(path.extname(preferredName) || "bin", path.basename(preferredName, path.extname(preferredName)));
  const destination = path.join(destinationDir, fileName);
  try {
    await fsp.rename(tempPath, destination);
  } catch {
    // Cross-device or locked file: fall back to copy + delete.
    await fsp.copyFile(tempPath, destination);
    await fsp.rm(tempPath, { force: true });
  }
  return { relativePath: toRelative(destination), fileName };
}

/** Writes a UTF-8 or binary buffer to a storage-relative path. */
export async function writeStorageFile(
  relativePath: string,
  data: string | Uint8Array
): Promise<string> {
  const absolute = toAbsolute(relativePath);
  await ensureDir(path.dirname(absolute));
  await fsp.writeFile(absolute, data);
  return relativePath;
}

/** Reads a storage file as a Buffer. */
export async function readStorageFile(relativePath: string): Promise<Buffer> {
  const absolute = toAbsolute(relativePath);
  if (!fs.existsSync(absolute)) throw notFound("Stored file is missing.");
  return fsp.readFile(absolute);
}

/** Reads a storage file as UTF-8 text. */
export async function readStorageText(relativePath: string): Promise<string> {
  return (await readStorageFile(relativePath)).toString("utf8");
}

/** Deletes a storage file if it exists (never throws for missing files). */
export async function deleteStorageFile(relativePath: string | null | undefined): Promise<void> {
  if (!relativePath) return;
  try {
    await fsp.rm(toAbsolute(relativePath), { force: true });
  } catch (error) {
    console.warn(`[framewright] could not delete ${relativePath}:`, error);
  }
}

/** Returns a read stream for streaming a file to the client. */
export function openStorageStream(relativePath: string): fs.ReadStream {
  const absolute = toAbsolute(relativePath);
  if (!fs.existsSync(absolute)) throw notFound("Stored file is missing.");
  return fs.createReadStream(absolute);
}

/** File size in bytes (0 when missing). */
export function storageFileSize(relativePath: string): number {
  try {
    return fs.statSync(toAbsolute(relativePath)).size;
  } catch {
    return 0;
  }
}

/** Extracts a safe download filename from a stored path. */
export function downloadName(relativePath: string, fallback = "file"): string {
  return sanitizeFilename(path.basename(relativePath), fallback);
}
