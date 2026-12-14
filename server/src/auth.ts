/**
 * Local authentication: password hashing and database-backed sessions.
 *
 * Password hashing uses **scrypt** (RFC 7914, part of Node's core crypto, no
 * native dependency to install) with:
 *   - N = 32768, r = 8, p = 1  (~32 MiB memory, deliberately slow),
 *   - a fresh 16-byte random salt per password,
 *   - a 32-byte derived key,
 *   - constant-time comparison of the derived keys.
 *
 * The stored format is `scrypt$N$r$p$<base64 salt>$<base64 hash>` so the cost
 * parameters travel with the hash and can be raised later without breaking
 * existing accounts.
 *
 * Sessions are opaque random bearer tokens.  Only the SHA-256 *hash* of a
 * token is stored, so a database dump does not yield usable session cookies.
 */

import crypto from "node:crypto";
import { randomUUID } from "node:crypto";
import { all, get, run } from "./db";
import { SESSION_TTL_MS } from "./config";

const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
// scrypt needs roughly 128 * N * r bytes; give it headroom.
const SCRYPT_MAX_MEM = 128 * SCRYPT_N * SCRYPT_R * 2;

function scryptAsync(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      KEY_LENGTH,
      { N: n, r, p, maxmem: SCRYPT_MAX_MEM },
      (error, derived) => (error ? reject(error) : resolve(derived))
    );
  });
}

/** Hashes a plaintext password for storage. */
export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== "string" || password.length < 8) {
    throw new Error("Password must be at least 8 characters long.");
  }
  const salt = crypto.randomBytes(SALT_LENGTH);
  const derived = await scryptAsync(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64")}$${derived.toString("base64")}`;
}

/** Constant-time password verification. Returns false for malformed records. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (typeof password !== "string" || typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const n = Number.parseInt(parts[1], 10);
  const r = Number.parseInt(parts[2], 10);
  const p = Number.parseInt(parts[3], 10);
  if (!Number.isFinite(n) || !Number.isFinite(r) || !Number.isFinite(p)) return false;

  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[4], "base64");
    expected = Buffer.from(parts[5], "base64");
  } catch {
    return false;
  }
  if (salt.length === 0 || expected.length === 0) return false;

  let actual: Buffer;
  try {
    actual = await scryptAsync(password, salt, n, r, p);
  } catch {
    return false;
  }
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export interface SessionRecord {
  id: string;
  user_id: string;
  expires_at: number;
}

export interface CreatedSession {
  token: string;
  expiresAt: number;
}

/** Creates a new session and returns the raw token (only ever sent in a cookie). */
export function createSession(userId: string, userAgent?: string): CreatedSession {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  run(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, user_agent)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [hashToken(token), userId, now, expiresAt, now, (userAgent ?? "").slice(0, 250)]
  );
  return { token, expiresAt };
}

interface SessionJoinRow {
  id: string;
  user_id: string;
  expires_at: number;
  last_seen_at: number;
  username: string;
  email: string;
  users_created_at: number;
}

/** Validates a raw session token, returning the authenticated user. */
export function validateSession(token: string | undefined | null): SessionUser | null {
  if (!token) return null;
  const row = get<SessionJoinRow>(
    `SELECT s.id, s.user_id, s.expires_at, s.last_seen_at,
            u.username, u.email, u.created_at AS users_created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.id = ?`,
    [hashToken(token)]
  );
  if (!row) return null;
  const now = Date.now();
  if (row.expires_at <= now) {
    run("DELETE FROM sessions WHERE id = ?", [row.id]);
    return null;
  }
  // Refresh `last_seen_at` at most once a minute to avoid a write per request.
  if (now - row.last_seen_at > 60_000) {
    run("UPDATE sessions SET last_seen_at = ? WHERE id = ?", [now, row.id]);
  }
  return {
    id: row.user_id,
    username: row.username,
    email: row.email,
    createdAt: row.users_created_at,
    sessionId: row.id,
    expiresAt: row.expires_at,
  };
}

export interface SessionUser {
  id: string;
  username: string;
  email: string;
  createdAt: number;
  sessionId: string;
  expiresAt: number;
}

/** Destroys one session (logout). */
export function destroySession(token: string | undefined | null): void {
  if (!token) return;
  run("DELETE FROM sessions WHERE id = ?", [hashToken(token)]);
}

/** Destroys every session of a user (password change / forced logout). */
export function destroyAllSessions(userId: string): number {
  return run("DELETE FROM sessions WHERE user_id = ?", [userId]).changes;
}

/** Removes expired sessions; called periodically by the server. */
export function purgeExpiredSessions(): number {
  return run("DELETE FROM sessions WHERE expires_at <= ?", [Date.now()]).changes;
}

/** Lists active sessions of a user (for the security UI). */
export function listSessions(userId: string): { id: string; created_at: number; expires_at: number; user_agent: string | null }[] {
  return all("SELECT id, created_at, expires_at, user_agent FROM sessions WHERE user_id = ? ORDER BY created_at DESC", [
    userId,
  ]);
}

export { randomUUID };
