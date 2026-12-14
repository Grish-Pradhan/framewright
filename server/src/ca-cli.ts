/**
 * `npm run ca:init` — creates (or reloads) the local demonstration
 * Certificate Authority and prints its public details.
 *
 * The CA private key is written encrypted at rest; this command never prints
 * key material.
 */

import "reflect-metadata"; // required before any @peculiar/x509 import
import { initConfig, PATHS } from "./config";
import { ensureLocalCa, getCaInfo } from "./certificates/ca";
import { migrate } from "./migrate";

initConfig();
migrate();

const ca = await ensureLocalCa();
const info = await getCaInfo();

console.log("");
console.log("Local Certificate Authority");
console.log("---------------------------");
console.log(`  name        : ${info.name}`);
console.log(`  subject     : ${info.subject}`);
console.log(`  serial      : ${info.serialNumber}`);
console.log(`  fingerprint : ${info.fingerprint}`);
console.log(`  valid from  : ${new Date(info.issuedAt).toISOString()}`);
console.log(`  valid until : ${new Date(info.expiresAt).toISOString()}`);
console.log(`  certificate : ${PATHS.ca}\\ca-cert.pem`);
console.log(`  encrypted key: ${PATHS.ca}\\ca-key.enc.json`);
console.log("");
console.log("This CA is a *local demonstration* trust anchor: it does not establish");
console.log("globally trusted identities. See SECURITY.md for details.");
void ca;
