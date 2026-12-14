/**
 * `npm run demo:seed` — creates three demo identities (Alice, Bob, Carol) with
 * signing + encryption key pairs and local-CA certificates.
 *
 * Purpose: make the multi-user scenarios (A signs, B verifies, C uses the
 * wrong key; authorised vs unauthorised decryption) demonstrable immediately
 * after installation without typing three registrations by hand.
 *
 * Idempotent: running it twice does not duplicate anything.  It never prints
 * or stores plaintext private keys — the demo private keys exist only for the
 * duration of this script (the corresponding certificates are usable by the
 * *registered* account, which must generate its own keys through the UI for
 * real work).
 *
 * Because a script cannot keep a browser-side non-extractable key, the demo
 * accounts are intended for *verification and access-control* demonstrations.
 * Signing/encryption demonstrations should use keys generated in the Security
 * Studio UI.
 */

import "reflect-metadata"; // required before any @peculiar/x509 import
import { initConfig } from "../config";
import { migrate } from "../migrate";
import { get, run } from "../db";
import { hashPassword } from "../auth";
import { registerKeyPair } from "../services/keys";
import { issueUserCertificate } from "../certificates/issue";
import { ensureLocalCa } from "../certificates/ca";
import { randomUUID } from "node:crypto";

initConfig();
migrate();
await ensureLocalCa();

const DEMO_PASSWORD = process.env.FRAMEWRIGHT_DEMO_PASSWORD ?? "Framewright!Demo1";

const demoUsers = [
  { username: "alice", email: "alice@example.local", role: "journalist — signs and publishes verified footage" },
  { username: "bob", email: "bob@example.local", role: "editor — verifies Alice's footage" },
  { username: "carol", email: "carol@example.local", role: "third party — holds her own keys, must not verify Alice's" },
];

interface Summary {
  username: string;
  action: string;
  detail: string;
}

const summary: Summary[] = [];

async function ensureUser(username: string, email: string): Promise<string> {
  const existing = get<{ id: string }>("SELECT id FROM users WHERE username = ?", [username]);
  if (existing) {
    summary.push({ username, action: "exists", detail: "account already present" });
    return existing.id;
  }
  const id = randomUUID();
  const now = Date.now();
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  run(
    "INSERT INTO users (id, username, email, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    [id, username, email, passwordHash, now, now]
  );
  summary.push({ username, action: "created", detail: `password: ${DEMO_PASSWORD}` });
  return id;
}

async function ensureKeysAndCertificates(userId: string, username: string): Promise<void> {
  const hasKey = get<{ id: string }>("SELECT id FROM key_pairs WHERE user_id = ? LIMIT 1", [userId]);
  if (hasKey) {
    summary.push({ username, action: "keys", detail: "key material already registered" });
    return;
  }

  for (const keyType of ["signing", "encryption"] as const) {
    const keyPair =
      keyType === "signing"
        ? ((await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
            "sign",
            "verify",
          ])) as CryptoKeyPair)
        : ((await crypto.subtle.generateKey(
            { name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
            true,
            ["encrypt", "decrypt"]
          )) as CryptoKeyPair);

    const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey));
    let base64 = "";
    for (const byte of spki) base64 += String.fromCharCode(byte);

    const record = await registerKeyPair({
      userId,
      keyType,
      publicKey: btoa(base64),
      label: `demo ${keyType} key`,
      source: "generated",
    });

    const issued = await issueUserCertificate({
      userId,
      username,
      email: `${username}@example.local`,
      keyPairId: record.id,
      purpose: keyType,
    });

    summary.push({
      username,
      action: `${keyType} certificate`,
      detail: `issued, serial ${issued.record.serialNumber.slice(0, 12)}…`,
    });
  }
}

for (const user of demoUsers) {
  const id = await ensureUser(user.username, user.email);
  await ensureKeysAndCertificates(id, user.username);
}

console.log("\nDemo seed summary");
console.log("-----------------");
for (const entry of summary) console.log(`  ${entry.username.padEnd(8)} ${entry.action.padEnd(22)} ${entry.detail}`);
console.log(`\nSign in with any of: ${demoUsers.map((u) => u.username).join(", ")} / ${DEMO_PASSWORD}`);
console.log("Roles: " + demoUsers.map((u) => `${u.username} = ${u.role}`).join("; "));
