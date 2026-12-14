/**
 * Browser key vault — the local home of private key material.
 *
 * Design rules (see README → Security model):
 *  - A *separate* IndexedDB database (`framewright-security`) so the editor's
 *    project database (`framewright-db`) is never touched or cleared.
 *  - Private keys are stored as **non-extractable** `CryptoKey` objects: they
 *    can sign and decrypt but can never be read back out, not even by code
 *    running in this page.
 *  - Keys are bound to the account (`userId`) that created them; lookups
 *    always filter by owner.
 *  - Plaintext private keys never leave this module, never go to the server,
 *    and are zeroed immediately after use during generation/backup.
 */

import { openDB, type IDBPDatabase } from "idb";
import { publicKeyFingerprint } from "../../../shared/hashes";
import { toBase64 } from "../../../shared/encoding";
import type { KeyType } from "../../../shared/types";
import type { RestoredKeyPair as BackupRestoredKeyPair } from "../../../shared/backup";

const DB_NAME = "framewright-security";
const DB_VERSION = 1;
const STORE = "keys";

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: "vaultId" });
          store.createIndex("byUser", "userId", { unique: false });
        }
      },
    });
  }
  return dbPromise;
}

export interface VaultKeyRecord {
  /** Local vault identity of this key (random UUID). */
  vaultId: string;
  /** `key_pairs.id` on the server (the public record). */
  serverKeyId: string;
  /** Owning account — other accounts never see this key. */
  userId: string;
  keyType: KeyType;
  /** Human-readable algorithm, e.g. `ECDSA P-256` / `RSA-OAEP 3072`. */
  algorithm: string;
  /** base64 SPKI of the public key (mirrors the server record). */
  publicKeyBase64: string;
  /** SHA-256 hex of the SPKI. */
  keyFingerprint: string;
  label: string;
  createdAt: number;
  /** Non-extractable: usable for crypto, impossible to export. */
  privateKey: CryptoKey;
}

export interface GeneratedKey {
  vaultId: string;
  keyType: KeyType;
  algorithm: string;
  publicKeyBase64: string;
  keyFingerprint: string;
  /**
   * PKCS#8 bytes of the freshly generated key — handed to the caller so a
   * password-protected backup can be created *before* the bytes are zeroed.
   * The daily-use copy in the vault is already non-extractable.
   * **Callers must zero this array when done.**
   */
  pkcs8: Uint8Array;
}

function algorithmLabel(keyType: KeyType): string {
  return keyType === "signing" ? "ECDSA P-256" : "RSA-OAEP 3072";
}

function keyId(): string {
  return crypto.randomUUID();
}

/**
 * Generates a key pair, immediately re-imports the private half as
 * non-extractable for vault storage, and returns the public key plus the
 * temporary PKCS#8 bytes for backup creation.
 */
export async function generateVaultKey(
  userId: string,
  keyType: KeyType,
  label: string
): Promise<GeneratedKey> {
  const extractable = true; // only long enough to export for backup
  const pair =
    keyType === "signing"
      ? ((await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, extractable, [
          "sign",
          "verify",
        ])) as CryptoKeyPair)
      : ((await crypto.subtle.generateKey(
          {
            name: "RSA-OAEP",
            modulusLength: 3072,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: "SHA-256",
          },
          extractable,
          ["encrypt", "decrypt"]
        )) as CryptoKeyPair);

  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const keyFingerprint = await publicKeyFingerprint(spki);

  // Daily-use copy: non-extractable, lives only in the vault.
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    pkcs8.slice().buffer,
    keyType === "signing"
      ? { name: "ECDSA", namedCurve: "P-256" }
      : { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    keyType === "signing" ? ["sign"] : ["decrypt"]
  );

  const vaultId = keyId();
  const record: VaultKeyRecord = {
    vaultId,
    serverKeyId: "", // filled in by the caller after registering with the server
    userId,
    keyType,
    algorithm: algorithmLabel(keyType),
    publicKeyBase64: toBase64(spki),
    keyFingerprint,
    label,
    createdAt: Date.now(),
    privateKey,
  };
  await putVaultKey(record);

  return {
    vaultId,
    keyType,
    algorithm: record.algorithm,
    publicKeyBase64: record.publicKeyBase64,
    keyFingerprint,
    pkcs8,
  };
}

/** Stores (or replaces) a vault record. */
export async function putVaultKey(record: VaultKeyRecord): Promise<void> {
  const db = await getDb();
  await db.put(STORE, record);
}

/** Links a vault key to its server-side `key_pairs.id`. */
export async function linkServerKey(vaultId: string, serverKeyId: string): Promise<void> {
  const db = await getDb();
  const record = await db.get(STORE, vaultId);
  if (!record) throw new Error("Key not found in the local vault.");
  record.serverKeyId = serverKeyId;
  await db.put(STORE, record);
}

/** All vault keys belonging to one account, newest first. */
export async function listVaultKeys(userId: string): Promise<VaultKeyRecord[]> {
  const db = await getDb();
  const records = await db.getAllFromIndex(STORE, "byUser", userId);
  return records.sort((a, b) => b.createdAt - a.createdAt);
}

/** Fetches one key, enforcing ownership. */
export async function getVaultKey(vaultId: string, userId: string): Promise<VaultKeyRecord> {
  const db = await getDb();
  const record = await db.get(STORE, vaultId);
  if (!record || record.userId !== userId) throw new Error("Key not found in the local vault.");
  return record;
}

/** Finds the vault key whose public fingerprint matches (e.g. to decrypt). */
export async function findVaultKeyByFingerprint(
  userId: string,
  fingerprint: string
): Promise<VaultKeyRecord | undefined> {
  const keys = await listVaultKeys(userId);
  return keys.find((key) => key.keyFingerprint.toLowerCase() === fingerprint.toLowerCase());
}

/** Removes a key from the vault (ownership enforced). */
export async function deleteVaultKey(vaultId: string, userId: string): Promise<void> {
  const db = await getDb();
  const record = await db.get(STORE, vaultId);
  if (!record || record.userId !== userId) throw new Error("Key not found in the local vault.");
  await db.delete(STORE, vaultId);
}

/**
 * Imports a decrypted backup: `restorePrivateKeyBackup` already re-imports the
 * key as non-extractable, so this only persists it.
 */
export async function importRestoredKey(
  userId: string,
  serverKeyId: string,
  restored: BackupRestoredKeyPair
): Promise<VaultKeyRecord> {
  const record: VaultKeyRecord = {
    vaultId: keyId(),
    serverKeyId,
    userId,
    keyType: restored.keyType,
    algorithm: restored.algorithm,
    publicKeyBase64: restored.publicKeyBase64,
    keyFingerprint: restored.keyFingerprint,
    label: restored.label,
    createdAt: restored.createdAt,
    privateKey: restored.privateKey,
  };
  await putVaultKey(record);
  return record;
}

/** Zeroes key bytes after use (best effort — JS strings can't be wiped). */
export function wipe(bytes: Uint8Array): void {
  bytes.fill(0);
}
