/**
 * `npm run db:migrate` — applies pending migrations and prints a summary.
 */

import { initConfig, DB_PATH, DATA_DIR } from "./config";
import { migrate, appliedMigrations } from "./migrate";

initConfig();

console.log(`[framewright] database: ${DB_PATH}`);
console.log(`[framewright] data dir: ${DATA_DIR}`);

const result = migrate();

if (result.applied.length === 0) {
  console.log("[framewright] no pending migrations.");
} else {
  for (const version of result.applied) console.log(`[framewright] applied ${version}`);
}
for (const warning of result.warnings) console.warn(`[framewright] warning: ${warning}`);

const applied = appliedMigrations();
console.log(`[framewright] ${applied.length} migration(s) recorded.`);
