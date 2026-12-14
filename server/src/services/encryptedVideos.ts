/**
 * Encrypted video package storage and validation (the MITM/key-substitution
 * choke point for the RSA-OAEP workflow).
 *
 * Before a package is accepted the server checks — without decrypting it:
 *   1. the package structure and version,
 *   2. that the *recipient certificate* named in the manifest is valid,
 *      trusted, unexpired, unrevoked and really belongs to the recipient,
 *   3. that the wrapped AES key's fingerprint equals the recipient
 *      certificate's public-key fingerprint (an attacker who swaps in their own
 *      public key fails here, because their fingerprint will not match the
 *      certificate the recipient actually holds),
 *   4. that the sender identity in the manifest matches the authenticated
 *      sender, and that the sender's signature over the manifest verifies with
 *      a certificate registered to that sender.
 *
 * The server cannot decrypt the payload (it has no private keys), which is
 * exactly the intended confidentiality property.
 */

import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { randomUUID } from "node:crypto";
import { all, get, run } from "../db";
import { PATHS } from "../config";
import { audit } from "../audit";
import { commitUpload, deleteStorageFile, downloadName, openStorageStream, toRelative, writeStorageFile } from "../storage";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { assertUsableForRecipient, validateCertificateRow } from "../certificates/validate";
import { getCertificateByFingerprint } from "../certificates/issue";
import {
  ENCRYPTED_PACKAGE_MAGIC,
  ENCRYPTED_PACKAGE_FORMAT,
  ENCRYPTED_PACKAGE_VERSION,
} from "../../../shared/constants";
import { verifyPackageSenderSignature, type EncryptedPackageManifest } from "../../../shared/encryption";
import { canonicalize } from "../../../shared/canonical";
import type { EncryptedVideoRecord } from "../../../shared/types";

const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;

/** Reads only the header + manifest of a `.fwenc` file (never the payload). */
export async function readPackageManifest(absolutePath: string): Promise<EncryptedPackageManifest> {
  const handle = await fsp.open(absolutePath, "r");
  try {
    const header = Buffer.alloc(12);
    const headerRead = await handle.read(header, 0, 12, 0);
    if (headerRead.bytesRead < 12) throw badRequest("File is too small to be an encrypted package.");
    if (header.subarray(0, 8).toString("utf8") !== ENCRYPTED_PACKAGE_MAGIC) {
      throw badRequest("Not a Framewright encrypted package (bad file signature).");
    }
    const manifestLength = header.readUInt32BE(8);
    if (manifestLength <= 0 || manifestLength > MAX_MANIFEST_BYTES) {
      throw badRequest("Encrypted package has an invalid manifest length.");
    }
    const manifestBuffer = Buffer.alloc(manifestLength);
    const read = await handle.read(manifestBuffer, 0, manifestLength, 12);
    if (read.bytesRead < manifestLength) throw badRequest("Encrypted package is truncated.");
    try {
      return JSON.parse(manifestBuffer.toString("utf8")) as EncryptedPackageManifest;
    } catch {
      throw badRequest("Encrypted package manifest is not valid JSON.");
    }
  } finally {
    await handle.close();
  }
}

function manifestDigest(manifest: EncryptedPackageManifest): string {
  return crypto.createHash("sha256").update(canonicalize(manifest), "utf8").digest("hex");
}

export interface StoreEncryptedPackageInput {
  /** Authenticated user performing the operation. */
  userId: string;
  /** Expected recipient (from the UI for sending, from the manifest for import). */
  recipientId?: string;
  /** multer temp file. */
  file: { path: string; originalname: string; size: number };
  /**
   * `send` — the caller is the sender and must match `manifest.sender`.
   * `import` — the caller is the recipient importing an offline package.
   */
  mode: "send" | "import";
  ip?: string | null;
}

export interface StoredEncryptedPackage {
  record: EncryptedVideoRecord;
  manifest: EncryptedPackageManifest;
  senderAuthenticated: boolean;
}

export async function storeEncryptedPackage(input: StoreEncryptedPackageInput): Promise<StoredEncryptedPackage> {
  try {
    return await storeEncryptedPackageInner(input);
  } catch (error) {
    // The temp upload is never needed again once the operation failed.
    await fsp.rm(input.file.path, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function storeEncryptedPackageInner(input: StoreEncryptedPackageInput): Promise<StoredEncryptedPackage> {
  let manifest: EncryptedPackageManifest;
  try {
    manifest = await readPackageManifest(input.file.path);
  } catch (error) {
    throw badRequest(error instanceof Error ? error.message : "Could not read the package.");
  }

  /** Rejects the package; the caller's wrapper removes the temp file. */
  function reject(message: string): never {
    throw badRequest(message);
  }

  if (manifest.format !== ENCRYPTED_PACKAGE_FORMAT) reject("Unsupported package format.");
  if (manifest.version !== ENCRYPTED_PACKAGE_VERSION) reject("Unsupported package version.");
  if (!manifest.packageId || !manifest.recipient || !manifest.sender || !manifest.encryption) {
    reject("Package manifest is missing required fields.");
  }

  // --- Package id / replay registry ---------------------------------------
  const duplicate = get<{ id: string; sender_id: string; recipient_id: string }>(
    "SELECT id, sender_id, recipient_id FROM encrypted_videos WHERE package_id = ?",
    [manifest.packageId]
  );
  if (duplicate) reject(`Package id ${manifest.packageId} has already been stored (possible replay).`);

  // --- Recipient identity ---------------------------------------------------
  const recipientRow = get<{ id: string; username: string }>(
    "SELECT id, username FROM users WHERE id = ?",
    [manifest.recipient.userId]
  );
  if (!recipientRow) reject("The recipient named in the package does not exist.");
  if (input.recipientId && input.recipientId !== manifest.recipient.userId) {
    reject("The selected recipient does not match the package recipient.");
  }
  if (input.mode === "send" && input.userId !== manifest.sender.userId) {
    reject("The package sender does not match the authenticated user.");
  }
  if (input.mode === "import" && input.userId !== manifest.recipient.userId) {
    reject("You can only import a package addressed to you.");
  }

  // --- Recipient certificate: trust + key binding (MITM defence) -----------
  if (!manifest.recipient.certificateId) reject("Package does not name a recipient certificate.");
  const { row: recipientCert, result: recipientValidation } = await assertUsableForRecipient(
    manifest.recipient.certificateId,
    manifest.recipient.userId
  );
  if (recipientValidation.fingerprint.toLowerCase() !== (manifest.recipient.certificateFingerprint ?? "").toLowerCase()) {
    reject("Recipient certificate fingerprint in the package does not match the registered certificate.");
  }
  if (recipientValidation.publicKeyFingerprint.toLowerCase() !== manifest.recipient.keyFingerprint.toLowerCase()) {
    reject(
      "Wrapped key fingerprint does not match the recipient certificate — public-key substitution attempt detected."
    );
  }

  // --- Sender authentication -------------------------------------------------
  let senderAuthenticated = false;
  const senderRow = get<{ id: string; username: string }>("SELECT id, username FROM users WHERE id = ?", [
    manifest.sender.userId,
  ]);
  if (!senderRow) reject("The sender named in the package does not exist.");

  if (manifest.signature) {
    const senderCertFp = (manifest.sender.certificateFingerprint ?? "").toLowerCase();
    const senderCert = senderCertFp ? getCertificateByFingerprint(senderCertFp) : undefined;
    if (!senderCert) reject("The sender's signing certificate is not registered.");
    if (senderCert.user_id !== manifest.sender.userId) {
      reject("The sender's certificate does not belong to the claimed sender identity.");
    }
    const validation = await validateCertificateRow(senderCert, {
      purpose: "signing",
      userId: input.userId,
      requireTrusted: true,
    });
    if (!validation.valid) reject(`Sender certificate rejected: ${validation.reason}`);

    const senderPem = await fsp.readFile(path.join(PATHS.storage, ...senderCert.certificate_path.split("/")), "utf8");
    const signatureOk = await verifyPackageSenderSignature(manifest, senderPem);
    if (!signatureOk) reject("Sender signature over the package manifest could not be verified.");
    if (manifest.signature.signerUserId !== manifest.sender.userId) {
      reject("Sender signature names a different identity than the manifest.");
    }
    senderAuthenticated = true;
  }

  // --- Persist ---------------------------------------------------------------
  const digest = manifestDigest(manifest);
  const registryRow = get<{ payload_sha256: string }>(
    "SELECT payload_sha256 FROM package_registry WHERE package_id = ?",
    [manifest.packageId]
  );
  if (registryRow && registryRow.payload_sha256 !== digest) {
    reject("Package id re-used with different content — replay or substitution attempt.");
  }
  if (!registryRow) {
    run(
      `INSERT INTO package_registry (id, package_id, package_type, owner_user_id, payload_sha256, first_seen_at, last_seen_at, seen_count)
       VALUES (?, ?, 'encryption', ?, ?, ?, ?, 1)`,
      [randomUUID(), manifest.packageId, manifest.recipient.userId, digest, Date.now(), Date.now()]
    );
  }

  const stored = await commitUpload(input.file.path, PATHS.encrypted, manifest.video?.filename || input.file.originalname);

  // Store the wrapped key separately as well (schema `encrypted_key_path`);
  // the package itself is self-contained, this copy is for auditability.
  const keyPath = toRelative(path.join(PATHS.encryptedKeys, `${manifest.packageId}.wrappedkey.json`));
  await writeStorageFile(
    keyPath,
    `${JSON.stringify(
      {
        packageId: manifest.packageId,
        algorithm: manifest.encryption.wrappedKey.algorithm,
        wrappedKey: manifest.encryption.wrappedKey.value,
        recipientKeyFingerprint: manifest.recipient.keyFingerprint,
        storedAt: new Date().toISOString(),
        note: "RSA-OAEP wrapped AES-256-GCM content key. Useless without the recipient's private key.",
      },
      null,
      2
    )}\n`
  );

  const id = randomUUID();
  run(
    `INSERT INTO encrypted_videos
       (id, user_id, sender_id, recipient_id, original_filename, encrypted_file_path, encryption_algorithm,
        encrypted_key_path, package_id, file_size, sha256_hash, sender_certificate_id, recipient_certificate_id,
        status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'delivered', ?)`,
    [
      id,
      manifest.recipient.userId,
      manifest.sender.userId,
      manifest.recipient.userId,
      manifest.video?.filename || input.file.originalname,
      stored.relativePath,
      manifest.encryption.algorithm,
      keyPath,
      manifest.packageId,
      input.file.size,
      manifest.video?.sha256 ?? null,
      manifest.signature ? (getCertificateByFingerprint((manifest.sender.certificateFingerprint ?? "").toLowerCase())?.id ?? null) : null,
      recipientCert.id,
      Date.now(),
    ]
  );

  audit({
    userId: input.userId,
    action: input.mode === "send" ? "video.encrypt.send" : "video.encrypt.import",
    resourceType: "encrypted_video",
    resourceId: id,
    result: "success",
    details:
      `Package ${manifest.packageId} → ${recipientRow.username} ` +
      `(${senderAuthenticated ? "sender signature verified" : "no sender signature"}), ` +
      `recipient certificate validated (${recipientValidation.trustedBy ?? "untrusted"}).`,
    ip: input.ip,
  });

  return { record: getEncryptedRecord(id), manifest, senderAuthenticated };
}

interface EncryptedRow {
  id: string;
  user_id: string;
  sender_id: string;
  recipient_id: string;
  original_filename: string;
  encrypted_file_path: string;
  encryption_algorithm: string;
  encrypted_key_path: string | null;
  package_id: string;
  file_size: number;
  sha256_hash: string | null;
  sender_certificate_id: string | null;
  recipient_certificate_id: string | null;
  status: string;
  created_at: number;
  sender_username?: string;
  recipient_username?: string;
}

function toEncryptedRecord(row: EncryptedRow): EncryptedVideoRecord {
  return {
    id: row.id,
    userId: row.user_id,
    senderId: row.sender_id,
    recipientId: row.recipient_id,
    originalFilename: row.original_filename,
    fileSize: row.file_size,
    sha256Hash: row.sha256_hash,
    packageId: row.package_id,
    encryptionAlgorithm: row.encryption_algorithm,
    status: row.status as EncryptedVideoRecord["status"],
    createdAt: row.created_at,
    senderUsername: row.sender_username,
    recipientUsername: row.recipient_username,
  };
}

function getEncryptedRecord(id: string): EncryptedVideoRecord {
  const row = get<EncryptedRow>(
    `SELECT e.*, su.username AS sender_username, ru.username AS recipient_username
       FROM encrypted_videos e
       JOIN users su ON su.id = e.sender_id
       JOIN users ru ON ru.id = e.recipient_id
      WHERE e.id = ?`,
    [id]
  );
  if (!row) throw notFound("Encrypted video not found.");
  return toEncryptedRecord(row);
}

/** Lists packages received by (or sent from) a user. */
export function listEncryptedVideos(userId: string, side: "received" | "sent"): EncryptedVideoRecord[] {
  const rows =
    side === "received"
      ? all<EncryptedRow>(
          `SELECT e.*, su.username AS sender_username, ru.username AS recipient_username
             FROM encrypted_videos e
             JOIN users su ON su.id = e.sender_id
             JOIN users ru ON ru.id = e.recipient_id
            WHERE e.recipient_id = ? ORDER BY e.created_at DESC`,
          [userId]
        )
      : all<EncryptedRow>(
          `SELECT e.*, su.username AS sender_username, ru.username AS recipient_username
             FROM encrypted_videos e
             JOIN users su ON su.id = e.sender_id
             JOIN users ru ON ru.id = e.recipient_id
            WHERE e.sender_id = ? ORDER BY e.created_at DESC`,
          [userId]
        );
  return rows.map(toEncryptedRecord);
}

/** Ownership-enforced lookup (recipient or sender). */
export function getAccessibleEncryptedVideo(id: string, userId: string): EncryptedRow {
  const row = get<EncryptedRow>(
    `SELECT e.*, su.username AS sender_username, ru.username AS recipient_username
       FROM encrypted_videos e
       JOIN users su ON su.id = e.sender_id
       JOIN users ru ON ru.id = e.recipient_id
      WHERE e.id = ?`,
    [id]
  );
  if (!row) throw notFound("Encrypted video not found.");
  if (row.recipient_id !== userId && row.sender_id !== userId) {
    throw forbidden("That package belongs to another user.");
  }
  return row;
}

/** Reads a stored package's manifest (for the decrypt UI). */
export async function readStoredManifest(row: EncryptedRow): Promise<EncryptedPackageManifest> {
  return readPackageManifest(path.join(PATHS.storage, ...row.encrypted_file_path.split("/")));
}

/** Streams a stored package to its owner. */
export function encryptedPackageStream(row: EncryptedRow): { stream: NodeJS.ReadableStream; name: string } {
  return {
    stream: openStorageStream(row.encrypted_file_path),
    name: `${downloadName(row.original_filename, "video")}.fwenc`,
  };
}

/**
 * Records that the recipient reported a successful local decryption.
 * (The server cannot verify plaintext it never sees — this is a client
 * attestation and is logged as such.)
 */
export function markDecrypted(id: string, userId: string, ip?: string | null): void {
  const row = getAccessibleEncryptedVideo(id, userId);
  if (row.recipient_id !== userId) throw forbidden("Only the recipient can mark a package as decrypted.");
  run("UPDATE encrypted_videos SET status = 'decrypted' WHERE id = ?", [id]);
  audit({
    userId,
    action: "video.decrypt",
    resourceType: "encrypted_video",
    resourceId: id,
    result: "success",
    details: `Recipient reported successful local decryption of ${row.original_filename}`,
    ip,
  });
}

/** Deletes a package the user owns (as sender or recipient). */
export async function deleteEncryptedVideo(id: string, userId: string): Promise<void> {
  const row = getAccessibleEncryptedVideo(id, userId);
  run("DELETE FROM encrypted_videos WHERE id = ?", [id]);
  await deleteStorageFile(row.encrypted_file_path);
  await deleteStorageFile(row.encrypted_key_path);
  audit({ userId, action: "video.delete_encrypted", resourceType: "encrypted_video", resourceId: id, result: "success" });
}
