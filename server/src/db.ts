/**
 * SQLite access layer.
 *
 * Uses Node's built-in `node:sqlite` (stable since Node 22/24) rather than a
 * native add-on such as `better-sqlite3`.  This matters for the assessment
 * environment: the application must install and run on a stock Windows laptop
 * with no build toolchain, no Docker and no network after installation, and a
 * pre-built native module would be the single most likely point of failure.
 *
 * Conventions:
 *  - ids are application-generated UUID strings,
 *  - timestamps are integer milliseconds since the epoch,
 *  - every statement is parameterised (no string interpolation of user data),
 *  - multi-statement changes run inside `transaction()`.
 */

import { DatabaseSync, type StatementSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { DB_PATH, ensureDirectories } from "./config";

let db: DatabaseSync | null = null;
const statementCache = new Map<string, StatementSync>();

/** Opens (once) and configures the SQLite database. */
export function getDb(): DatabaseSync {
  if (db) return db;
  ensureDirectories();
  db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA synchronous = NORMAL;");
  return db;
}

/** Closes the database (used by tests and graceful shutdown). */
export function closeDb(): void {
  statementCache.clear();
  db?.close();
  db = null;
}

function prepare(sql: string): StatementSync {
  const cached = statementCache.get(sql);
  if (cached) return cached;
  const statement = getDb().prepare(sql);
  statementCache.set(sql, statement);
  return statement;
}

export type SqlParams = (string | number | bigint | null | Uint8Array)[];

/** Runs a query and returns every row. */
export function all<T = Record<string, unknown>>(sql: string, params: SqlParams = []): T[] {
  return prepare(sql).all(...params) as unknown as T[];
}

/** Runs a query and returns the first row, or `undefined`. */
export function get<T = Record<string, unknown>>(sql: string, params: SqlParams = []): T | undefined {
  return prepare(sql).get(...params) as unknown as T | undefined;
}

/** Runs a statement and returns `{ changes, lastInsertRowid }`. */
export function run(sql: string, params: SqlParams = []): { changes: number; lastInsertRowid: number } {
  const result = prepare(sql).run(...params);
  return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
}

/** Executes raw SQL (migrations, pragmas). */
export function exec(sql: string): void {
  getDb().exec(sql);
}

/**
 * Runs `fn` inside a transaction, committing on success and rolling back on
 * any thrown error.  Nested calls reuse the outer transaction.
 */
export function transaction<T>(fn: () => T): T {
  const database = getDb();
  // node:sqlite has no savepoint API, so we track depth ourselves.
  const depth = transactionDepth.get(database) ?? 0;
  if (depth === 0) database.exec("BEGIN");
  transactionDepth.set(database, depth + 1);
  try {
    const result = fn();
    if (depth === 0) database.exec("COMMIT");
    transactionDepth.set(database, depth);
    return result;
  } catch (error) {
    if (depth === 0) {
      try {
        database.exec("ROLLBACK");
      } catch {
        /* already rolled back */
      }
    }
    transactionDepth.set(database, depth);
    throw error;
  }
}

const transactionDepth = new WeakMap<DatabaseSync, number>();

/** Deletes the database file (test helper / `npm run db:reset`). */
export function deleteDatabaseFile(): void {
  closeDb();
  for (const suffix of ["", "-wal", "-shm"]) {
    const file = `${DB_PATH}${suffix}`;
    if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  }
  const dir = path.dirname(DB_PATH);
  if (fs.existsSync(dir)) {
    // Nothing else to do; directory may contain storage and is left alone.
  }
}
