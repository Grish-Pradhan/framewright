/**
 * Password-protected private-key backups.
 *
 * A backup is the *only* place a private key ever exists in extractable form.
 * The workflow is:
 *   1. generate an extractable key pair,
 *   2. export the PKCS#8 private key,
 *   3. encrypt it here with PBKDF2-SHA-256 (600k iterations, 16-byte salt)
 *      and AES-256-GCM (12-byte nonce, 128-bit tag, authenticated header),
 *   4. re-import the private key as a *non-extractable* CryptoKey for daily use,
 *   5. zero the raw PKCS#8 bytes.
 *
 * The resulting JSON never contains plaintext key material and is safe to keep
 * on disk, in IndexedDB, or hand to another machine controlled by the same
 * identity.
 */

import { BACKUP_PBKDF2_ITERATIONS, PRIVATE_KEY_BACKUP_FORMAT, PRIVATE_KEY_BACKUP_VERSION } from "./constants";
import { canonicalize } from "./canonical";
import { fromBase64, fromUtf8, toBase64, toUtf8 } from "./encoding";
import type { KeyType } from "./types";

export interface PrivateKeyBackup {
  format: typeof PRIVATE_KEY_BACKUP_FORMAT;
  version: typeof PRIVATE_KEY_BACKUP_VERSION;
  keyType: KeyType;
  algorithm: string;
  keyId: string;
  label: string;
  /** base64 SubjectPublicKeyInfo of the backed-up key. */
  publicKey: string;
  /** SHA-256 hex of the public key. */
  keyFingerprint: string;
  kdf: { name: "PBKDF2-SHA256"; iterations: number; salt: string };
  cipher: { name: "AES-256-GCM"; iv: string; tagLength: 128 };
  /** base64 ciphertext (ciphertext‖tag). */
  ciphertext: string;
  createdAt: string;
}

/** The authenticated header: everything except `ciphertext`. */
function backupHeader(backup: Omit<PrivateKeyBackup, "ciphertext">): string {
  return canonicalize({
    format: backup.format,
    version: backup.version,
    keyType: backup.keyType,
    algorithm: backup.algorithm,
    keyId: backup.keyId,
    label: backup.label,
    publicKey: backup.publicKey,
    keyFingerprint: backup.keyFingerprint,
    kdf: backup.kdf,
    cipher: backup.cipher,
    createdAt: backup.createdAt,
  });
}

async function deriveBackupKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", toUtf8(password).slice().buffer, "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt.slice().buffer, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export interface CreateBackupInput {
  keyType: KeyType;
  algorithm: string;
  keyId: string;
  label: string;
  /** PKCS#8 DER bytes of the private key (will be zeroed by the caller). */
  pkcs8: Uint8Array;
  /** base64 SPKI of the matching public key. */
  publicKeyBase64: string;
  keyFingerprint: string;
  password: string;
  now?: Date;
}

/** Encrypts a PKCS#8 private key under a password. */
export async function createPrivateKeyBackup(input: CreateBackupInput): Promise<PrivateKeyBackup> {
  if (input.password.length < 8) {
    throw new Error("Backup password must be at least 8 characters long.");
  }
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const key = await deriveBackupKey(input.password, salt, BACKUP_PBKDF2_ITERATIONS);
  const header: Omit<PrivateKeyBackup, "ciphertext"> = {
    format: PRIVATE_KEY_BACKUP_FORMAT,
    version: PRIVATE_KEY_BACKUP_VERSION,
    keyType: input.keyType,
    algorithm: input.algorithm,
    keyId: input.keyId,
    label: input.label,
    publicKey: input.publicKeyBase64,
    keyFingerprint: input.keyFingerprint,
    kdf: { name: "PBKDF2-SHA256", iterations: BACKUP_PBKDF2_ITERATIONS, salt: toBase64(salt) },
    cipher: { name: "AES-256-GCM", iv: toBase64(iv), tagLength: 128 },
    createdAt: (input.now ?? new Date()).toISOString(),
  };

  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv.slice().buffer, additionalData: toUtf8(backupHeader(header)), tagLength: 128 },
    key,
    input.pkcs8.slice().buffer
  );

  return { ...header, ciphertext: toBase64(ciphertext) };
}

/** Serialises a backup for download/storage. */
export function serializeBackup(backup: PrivateKeyBackup): string {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

/** Parses and structurally validates a backup file. */
export function parsePrivateKeyBackup(text: string): PrivateKeyBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Backup file is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("Backup file is not a JSON object.");
  const backup = parsed as Partial<PrivateKeyBackup>;
  if (backup.format !== PRIVATE_KEY_BACKUP_FORMAT) throw new Error("Not a Framewright private-key backup.");
  if (backup.version !== PRIVATE_KEY_BACKUP_VERSION) {
    throw new Error(`Unsupported backup version ${String(backup.version)}.`);
  }
  if (!backup.ciphertext || !backup.kdf?.salt || !backup.cipher?.iv || !backup.publicKey) {
    throw new Error("Backup file is missing required fields.");
  }
  return backup as PrivateKeyBackup;
}

export interface RestoredKeyPair {
  keyType: KeyType;
  algorithm: string;
  keyId: string;
  label: string;
  /** Non-extractable private key ready for daily use. */
  privateKey: CryptoKey;
  /** base64 SPKI of the public key. */
  publicKeyBase64: string;
  keyFingerprint: string;
  createdAt: number;
}

/**
 * Decrypts a backup and re-imports the private key as **non-extractable**.
 * The restored key can sign/decrypt but can never be exported again, so a
 * restored device behaves exactly like the original.
 */
export async function restorePrivateKeyBackup(backup: PrivateKeyBackup, password: string): Promise<RestoredKeyPair> {
  const salt = fromBase64(backup.kdf.salt);
  const iv = fromBase64(backup.cipher.iv);
  const key = await deriveBackupKey(password, salt, backup.kdf.iterations);

  let pkcs8: ArrayBuffer;
  try {
    pkcs8 = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: iv.slice().buffer,
        additionalData: toUtf8(backupHeader(backup)),
        tagLength: 128,
      },
      key,
      fromBase64(backup.ciphertext).slice().buffer
    );
  } catch {
    throw new Error("Incorrect backup password, or the backup file has been tampered with (authentication failed).");
  }

  const algorithm =
    backup.keyType === "signing"
      ? { name: "ECDSA", namedCurve: "P-256" }
      : { name: "RSA-OAEP", hash: "SHA-256" };
  const usages: KeyUsage[] = backup.keyType === "signing" ? ["sign"] : ["decrypt"];

  const privateKey = await crypto.subtle.importKey("pkcs8", pkcs8, algorithm, false, usages);

  // Best-effort wipe of the plaintext key bytes still held in memory.
  new Uint8Array(pkcs8).fill(0);

  return {
    keyType: backup.keyType,
    algorithm: backup.algorithm,
    keyId: backup.keyId,
    label: backup.label,
    privateKey,
    publicKeyBase64: backup.publicKey,
    keyFingerprint: backup.keyFingerprint,
    createdAt: Date.parse(backup.createdAt) || Date.now(),
  };
}

/** Reads the decoded backup text (helper for file inputs). */
export async function readBackupFile(file: Blob): Promise<PrivateKeyBackup> {
  return parsePrivateKeyBackup(await file.text());
}

export { fromUtf8 };
