/**
 * Server configuration.
 *
 * Everything lives in a per-user application-data directory (never a temp
 * folder) so the database, media and certificate material survive reboots and
 * are easy to back up or wipe:
 *
 *   %LOCALAPPDATA%\Framewright\
 *     framewright.db          SQLite database
 *     storage\                videos, signatures, packages, keys, CA material
 *     secrets\                generated local secrets (session/CA passphrase)
 *
 * All settings can be overridden with environment variables (see
 * `.env.example`).  No secret is ever hard-coded.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const here = path.dirname(fileURLToPath(import.meta.url));
/** `server/` directory — used to locate `.env` and `migrations/`. */
export const SERVER_ROOT = path.resolve(here, "..");
/** Repository root (the Framewright frontend lives here). */
export const REPO_ROOT = path.resolve(SERVER_ROOT, "..");

// Load `server/.env` if present (optional — everything has a sane default).
dotenv.config({ path: path.join(SERVER_ROOT, ".env") });

function env(name: string, fallback?: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

function envInt(name: string, fallback: number): number {
  const raw = env(name);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function defaultDataDir(): string {
  const override = env("FRAMEWRIGHT_DATA_DIR");
  if (override) return path.resolve(override);
  const base = env("LOCALAPPDATA") ?? env("APPDATA") ?? path.join(os.homedir(), "AppData", "Local");
  return path.join(base, "Framewright");
}

/** Root application-data directory. */
export const DATA_DIR = defaultDataDir();
export const DB_PATH = env("FRAMEWRIGHT_DB_PATH", path.join(DATA_DIR, "framewright.db"))!;

export const STORAGE_DIR = path.join(DATA_DIR, "storage");
export const PATHS = {
  data: DATA_DIR,
  db: DB_PATH,
  storage: STORAGE_DIR,
  videos: path.join(STORAGE_DIR, "videos"),
  signatures: path.join(STORAGE_DIR, "signatures"),
  encrypted: path.join(STORAGE_DIR, "encrypted"),
  encryptedKeys: path.join(STORAGE_DIR, "encrypted", "keys"),
  keys: path.join(STORAGE_DIR, "keys"),
  ca: path.join(STORAGE_DIR, "ca"),
  issued: path.join(STORAGE_DIR, "ca", "issued"),
  tmp: path.join(STORAGE_DIR, "tmp"),
  secrets: path.join(DATA_DIR, "secrets"),
  migrations: path.join(SERVER_ROOT, "migrations"),
  dist: path.join(REPO_ROOT, "dist"),
};

/** HTTP port of the API (and, in production, of the built frontend). */
export const PORT = envInt("FRAMEWRIGHT_PORT", 4321);
// Bind to all interfaces so other computers on the LAN can access the app.
// Set FRAMEWRIGHT_HOST=127.0.0.1 to restrict to this machine only.
export const HOST = env("FRAMEWRIGHT_HOST", "0.0.0.0")!;

/** Origins allowed to call the API with credentials. */
export const ALLOWED_ORIGINS = (env(
  "FRAMEWRIGHT_ALLOWED_ORIGINS",
  "http://localhost:5173,http://127.0.0.1:5173"
)!)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

/** Public origin when deployed (e.g. https://framewright.example.com). */
export const PUBLIC_ORIGIN = env("FRAMEWRIGHT_PUBLIC_ORIGIN");

/** Trust reverse proxy headers (set true when behind nginx/caddy/cloudflare). */
export const TRUST_PROXY = env("FRAMEWRIGHT_TRUST_PROXY", "false") === "true";

/** Optional HTTPS (needed for crypto.subtle on non-localhost devices). */
export const TLS_CERT_PATH = env("FRAMEWRIGHT_TLS_CERT");
export const TLS_KEY_PATH = env("FRAMEWRIGHT_TLS_KEY");

/** Maximum upload size for videos/packages (bytes). */
export const MAX_UPLOAD_BYTES = envInt("FRAMEWRIGHT_MAX_UPLOAD_BYTES", 4 * 1024 * 1024 * 1024);

/** Session lifetime in milliseconds (default 7 days). */
export const SESSION_TTL_MS = envInt("FRAMEWRIGHT_SESSION_TTL_HOURS", 24 * 7) * 60 * 60 * 1000;

/** Cookie name used for the session token. */
export const SESSION_COOKIE = "fw_session";

function ensureDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Creates every directory the server needs. */
export function ensureDirectories(): void {
  for (const dir of [
    PATHS.data,
    PATHS.storage,
    PATHS.videos,
    PATHS.signatures,
    PATHS.encrypted,
    PATHS.encryptedKeys,
    PATHS.keys,
    PATHS.ca,
    PATHS.issued,
    PATHS.tmp,
    PATHS.secrets,
  ]) {
    ensureDir(dir);
  }
}

function loadOrCreateSecret(fileName: string, bytes = 32, label: string): string {
  const file = path.join(PATHS.secrets, fileName);
  try {
    const existing = fs.readFileSync(file, "utf8").trim();
    if (existing.length >= 32) return existing;
  } catch {
    /* first run */
  }
  const secret = crypto.randomBytes(bytes).toString("base64url");
  ensureDir(PATHS.secrets);
  fs.writeFileSync(file, `${secret}\n`, { mode: 0o600 });
  console.warn(
    `[framewright] Generated a new local ${label} secret at ${file}. ` +
      `Back it up if you care about the data it protects, and never commit it.`
  );
  return secret;
}

/**
 * Secret used to sign session cookies' lookup table (actually: the session
 * tokens are random and stored hashed, so this is used for cookie integrity).
 */
export const SESSION_SECRET = env("FRAMEWRIGHT_SESSION_SECRET") ?? loadOrCreateSecret("session.secret", 32, "session");

/**
 * Passphrase that encrypts the local CA private key at rest.
 * Provided via `FRAMEWRIGHT_CA_PASSPHRASE` in `.env`; generated on first run
 * otherwise (see SECURITY.md for the trade-off).
 */
export const CA_PASSPHRASE = env("FRAMEWRIGHT_CA_PASSPHRASE") ?? loadOrCreateSecret("ca.passphrase", 32, "CA passphrase");

/** Node environment. */
export const NODE_ENV = env("NODE_ENV", "development")!;
export const IS_PRODUCTION = NODE_ENV === "production";
export const IS_PROD = IS_PRODUCTION;

/** Secure cookies: default on in production, or when public origin is https. */
export const SECURE_COOKIES =
  env("FRAMEWRIGHT_SECURE_COOKIES") === "true" ||
  (IS_PRODUCTION && env("FRAMEWRIGHT_SECURE_COOKIES") !== "false") ||
  (PUBLIC_ORIGIN?.startsWith("https://") ?? false);

/** Creates all directories; call once at startup. */
export function initConfig(): void {
  ensureDirectories();
}
