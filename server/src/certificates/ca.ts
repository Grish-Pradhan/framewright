/**
 * Local demonstration Certificate Authority.
 *
 * Design notes:
 *  - The CA uses an **RSA-3072** key (RSASSA-PKCS1-v1_5 / SHA-256), which is
 *    what X.509 tooling expects from a CA and keeps leaf keys free to be
 *    ECDSA P-256 (signing) or RSA-OAEP (encryption).
 *  - The CA private key is stored **encrypted at rest** with a passphrase that
 *    comes from the environment (`FRAMEWRIGHT_CA_PASSPHRASE`) or is generated
 *    once into `secrets/ca.passphrase`.  It is kept in its own directory,
 *    separate from user keys, and is never returned by any API endpoint.
 *  - The CA certificate and public key are public; they are what clients use
 *    to validate chains.
 *
 * This CA is a *local demonstration* CA: it does not establish globally trusted
 * identities.  Every UI surface that shows CA-issued certificates repeats that
 * disclaimer (see `LOCAL_CA_DISCLAIMER`).
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import * as x509 from "@peculiar/x509";
import { CA_PASSPHRASE, PATHS } from "../config";
import { get, run } from "../db";
import { toRelative } from "../storage";
import { HttpError } from "../errors";

const CA_CERT_FILE = "ca-cert.pem";
const CA_KEY_FILE = "ca-key.enc.json";
const CA_NAME = "Framewright Local CA";
const CA_ORG = "Framewright Secure Studio";
const CA_VALIDITY_DAYS = 10 * 365;

interface EncryptedCaKey {
  format: "FramewrightCaKey";
  version: 1;
  kdf: { name: "scrypt"; salt: string; N: number; r: number; p: number };
  cipher: { name: "aes-256-gcm"; iv: string; tagLength: 128 };
  ciphertext: string;
  createdAt: string;
}

export interface LocalCa {
  id: string;
  name: string;
  certPem: string;
  cert: x509.X509Certificate;
  /** base64 SPKI of the CA public key. */
  publicKeySpki: string;
  privateKey: CryptoKey;
  fingerprint: string;
  serialNumber: string;
  subject: string;
  notBefore: number;
  notAfter: number;
}

function caCertPath(): string {
  return path.join(PATHS.ca, CA_CERT_FILE);
}
function caKeyPath(): string {
  return path.join(PATHS.ca, CA_KEY_FILE);
}

function serialHex(byteLength = 16): string {
  const bytes = crypto.randomBytes(byteLength);
  bytes[0] = (bytes[0] & 0x7f) | 0x01; // keep the INTEGER positive and non-zero
  return bytes.toString("hex");
}

async function encryptCaKey(pkcs8: Uint8Array): Promise<EncryptedCaKey> {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const N = 16384;
  const r = 8;
  const p = 1;
  const key = crypto.scryptSync(CA_PASSPHRASE, salt, 32, { N, r, p, maxmem: 128 * N * r * 2 });
  const header = {
    format: "FramewrightCaKey" as const,
    version: 1 as const,
    kdf: { name: "scrypt" as const, salt: salt.toString("base64"), N, r, p },
    cipher: { name: "aes-256-gcm" as const, iv: iv.toString("base64"), tagLength: 128 as const },
    createdAt: new Date().toISOString(),
  };
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify(header), "utf8"));
  const ciphertext = Buffer.concat([cipher.update(pkcs8), cipher.final(), cipher.getAuthTag()]);
  return { ...header, ciphertext: ciphertext.toString("base64") };
}

async function decryptCaKey(file: EncryptedCaKey): Promise<Uint8Array> {
  const salt = Buffer.from(file.kdf.salt, "base64");
  const iv = Buffer.from(file.cipher.iv, "base64");
  const key = crypto.scryptSync(CA_PASSPHRASE, salt, 32, {
    N: file.kdf.N,
    r: file.kdf.r,
    p: file.kdf.p,
    maxmem: 128 * file.kdf.N * file.kdf.r * 2,
  });
  const header = {
    format: file.format,
    version: file.version,
    kdf: file.kdf,
    cipher: file.cipher,
    createdAt: file.createdAt,
  };
  const tag = Buffer.from(file.ciphertext, "base64").subarray(-16);
  const body = Buffer.from(file.ciphertext, "base64").subarray(0, -16);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(JSON.stringify(header), "utf8"));
  decipher.setAuthTag(tag);
  try {
    return new Uint8Array(Buffer.concat([decipher.update(body), decipher.final()]));
  } catch {
    throw new HttpError(
      500,
      "Could not decrypt the local CA private key. Check FRAMEWRIGHT_CA_PASSPHRASE in server/.env.",
      "ca_unlock_failed"
    );
  }
}

/** Creates the CA if it does not exist yet. Idempotent. */
export async function ensureLocalCa(): Promise<LocalCa> {
  const certPath = caCertPath();
  const keyPath = caKeyPath();

  if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
    await createLocalCa(certPath, keyPath);
  }

  const certPem = await fsp.readFile(certPath, "utf8");
  const keyFile = JSON.parse(await fsp.readFile(keyPath, "utf8")) as EncryptedCaKey;
  const pkcs8 = await decryptCaKey(keyFile);

  const cert = new x509.X509Certificate(certPem);
  const privateKey = (await crypto.subtle.importKey(
    "pkcs8",
    pkcs8.slice().buffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
    // `node:crypto` and `lib.dom` declare two structurally identical but
    // nominally different `CryptoKey` types; the runtime object is the same
    // WebCrypto key, so the assertion is safe.
  )) as unknown as CryptoKey;
  new Uint8Array(pkcs8).fill(0);

  const publicKeySpki = Buffer.from(cert.publicKey.rawData).toString("base64");
  const fingerprint = crypto.createHash("sha256").update(Buffer.from(cert.rawData)).digest("hex");

  // Keep the CA row in sync (it also serves as the trust anchor registry row).
  const existing = get<{ id: string }>("SELECT id FROM certificate_authorities WHERE id = ?", ["local-ca"]);
  if (!existing) {
    run(
      `INSERT INTO certificate_authorities (id, name, certificate_path, public_key, fingerprint, created_at, trusted)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
      ["local-ca", CA_NAME, toRelative(certPath), publicKeySpki, fingerprint, Date.now()]
    );
  } else {
    run("UPDATE certificate_authorities SET certificate_path = ?, public_key = ?, fingerprint = ? WHERE id = ?", [
      toRelative(certPath),
      publicKeySpki,
      fingerprint,
      "local-ca",
    ]);
  }

  return {
    id: "local-ca",
    name: CA_NAME,
    certPem,
    cert,
    publicKeySpki,
    privateKey,
    fingerprint,
    serialNumber: cert.serialNumber,
    subject: cert.subject,
    notBefore: cert.notBefore.getTime(),
    notAfter: cert.notAfter.getTime(),
  };
}

async function createLocalCa(certPath: string, keyPath: string): Promise<void> {
  console.log("[framewright] creating the local demonstration Certificate Authority…");
  const keyPair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"]
  )) as CryptoKeyPair;

  const notBefore = new Date(Date.now() - 5 * 60_000);
  const notAfter = new Date(Date.now() + CA_VALIDITY_DAYS * 86_400_000);

  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    name: `CN=${CA_NAME}, O=${CA_ORG}, C=GB`,
    keys: keyPair,
    serialNumber: serialHex(),
    notBefore,
    notAfter,
    signingAlgorithm: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    extensions: [
      new x509.BasicConstraintsExtension(true, 0, true),
      new x509.KeyUsagesExtension(
        x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign | x509.KeyUsageFlags.digitalSignature,
        true
      ),
      await x509.SubjectKeyIdentifierExtension.create(keyPair.publicKey),
    ],
  });

  const certPem = cert.toString("pem");
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));
  const encrypted = await encryptCaKey(pkcs8);
  new Uint8Array(pkcs8).fill(0);

  await fsp.mkdir(PATHS.ca, { recursive: true });
  await fsp.writeFile(certPath, certPem, { mode: 0o644 });
  await fsp.writeFile(keyPath, `${JSON.stringify(encrypted, null, 2)}\n`, { mode: 0o600 });
}

/** Public description of the CA for the UI (never includes key material). */
export interface CaInfo {
  id: string;
  name: string;
  subject: string;
  issuer: string;
  serialNumber: string;
  fingerprint: string;
  certificatePem: string;
  publicKey: string;
  issuedAt: number;
  expiresAt: number;
  trusted: true;
}

export async function getCaInfo(): Promise<CaInfo> {
  const ca = await ensureLocalCa();
  return {
    id: ca.id,
    name: ca.name,
    subject: ca.subject,
    issuer: ca.cert.issuer,
    serialNumber: ca.serialNumber,
    fingerprint: ca.fingerprint,
    certificatePem: ca.certPem,
    publicKey: ca.publicKeySpki,
    issuedAt: ca.notBefore,
    expiresAt: ca.notAfter,
    trusted: true,
  };
}
