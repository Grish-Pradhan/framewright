/**
 * Test isolation.
 *
 * Runs before every test file: the whole application (database, storage,
 * CA material) is pointed at a disposable directory so tests never touch the
 * real `%LOCALAPPDATA%\Framewright` data of the person running them.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = path.join(os.tmpdir(), "framewright-secure-studio-tests");

// Fresh state for each test file (files run sequentially — see vitest.config).
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

process.env.FRAMEWRIGHT_DATA_DIR = dataDir;
process.env.FRAMEWRIGHT_DB_PATH = path.join(dataDir, "framewright-test.db");
process.env.FRAMEWRIGHT_SESSION_SECRET = "test-session-secret-not-used-in-production";
process.env.FRAMEWRIGHT_CA_PASSPHRASE = "test-ca-passphrase";
process.env.NODE_ENV = "test";
process.env.FRAMEWRIGHT_ALLOWED_ORIGINS = "http://localhost:5173";
