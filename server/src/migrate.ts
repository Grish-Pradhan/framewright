/**
 * Minimal forward-only SQL migration runner.
 *
 * Files in `server/migrations/` are applied in lexicographic order exactly
 * once, each inside a transaction, and recorded with a SHA-256 checksum so a
 * modified historical migration is detected instead of silently ignored.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { exec, get, all, run, transaction } from "./db";
import { PATHS } from "./config";

export interface MigrationFile {
  version: string;
  file: string;
  sql: string;
  checksum: string;
}

function ensureMigrationTable(): void {
  exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     TEXT PRIMARY KEY,
      applied_at  INTEGER NOT NULL,
      checksum    TEXT NOT NULL
    );
  `);
}

/** Reads and sorts every migration file. */
export function readMigrations(dir: string = PATHS.migrations): MigrationFile[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => {
      const sql = fs.readFileSync(path.join(dir, name), "utf8");
      return {
        version: name.replace(/\.sql$/, ""),
        file: name,
        sql,
        checksum: crypto.createHash("sha256").update(sql).digest("hex"),
      };
    });
}

export interface MigrateResult {
  applied: string[];
  skipped: string[];
  warnings: string[];
}

/** Applies every pending migration. Safe to run repeatedly. */
export function migrate(dir: string = PATHS.migrations): MigrateResult {
  ensureMigrationTable();
  const result: MigrateResult = { applied: [], skipped: [], warnings: [] };

  for (const migration of readMigrations(dir)) {
    const existing = get<{ version: string; checksum: string }>(
      "SELECT version, checksum FROM schema_migrations WHERE version = ?",
      [migration.version]
    );
    if (existing) {
      if (existing.checksum !== migration.checksum) {
        result.warnings.push(
          `Migration ${migration.file} changed after it was applied (checksum mismatch). ` +
            `Create a new migration instead of editing an applied one.`
        );
      }
      result.skipped.push(migration.version);
      continue;
    }

    transaction(() => {
      exec(migration.sql);
      run("INSERT INTO schema_migrations (version, applied_at, checksum) VALUES (?, ?, ?)", [
        migration.version,
        Date.now(),
        migration.checksum,
      ]);
    });
    result.applied.push(migration.version);
  }

  return result;
}

/** Lists applied migrations. */
export function appliedMigrations(): { version: string; applied_at: number }[] {
  ensureMigrationTable();
  return all<{ version: string; applied_at: number }>(
    "SELECT version, applied_at FROM schema_migrations ORDER BY version"
  );
}
