/**
 * Video signing: storing signed packages and verifying them server-side.
 *
 * Verification never trusts the package's claim about the video — the file is
 * re-hashed from disk with SHA-256 — and never trusts the package's claim about
 * the signer: the carried certificate must parse, be chained to the local CA,
 * be unexpired/unrevoked, and be *registered to the user id named in the
 * signed payload* with a matching public-key fingerprint.
 *
 * Package ids are recorded in `package_registry`; re-using an id with a
 * different payload is rejected as a replay/substitution attempt.
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { randomUUID } from "node:crypto";
import { all, get, run } from "../db";
import { PATHS } from "../config";
import { audit } from "../audit";
import { commitUpload, deleteStorageFile, downloadName, openStorageStream, toRelative } from "../storage";
import { badRequest, forbidden, notFound } from "../errors";
import { validateCertificateRow } from "../certificates/validate";
import { getCertificateByFingerprint } from "../certificates/issue";
import {
  signatureSignablePayload,
  verifySignaturePackage,
  type SignaturePackage,
} from "../../../shared/signatures";
import type { CertificateValidationResult, SignatureCheck, SignatureVerificationResult, SignedVideoRecord } from "../../../shared/types";

/** Streaming SHA-256 of a file on disk. */
export async function sha256File(absolutePath: string): Promise<{ sha256: string; size: number }> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    let size = 0;
    const stream = fs.createReadStream(absolutePath, { highWaterMark: 1024 * 1024 });
    stream.on("data", (chunk) => {
      hash.update(chunk);
      size += (chunk as Buffer).length;
    });
    stream.on("error", reject);
    stream.on("end", () => resolve({ sha256: hash.digest("hex"), size }));
  });
}

function packagePayloadDigest(pkg: SignaturePackage, actualSha256: string): string {
  const canonical = `${signatureSignablePayload(pkg)}|${actualSha256.toLowerCase()}`;
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export interface VerifyInput {
  /** User performing the verification (for trust lookups + audit). */
  userId: string;
  /** Absolute path of the video file to re-hash. */
  videoPath: string;
  /** Raw text of the `.fwsig` package. */
  packageText: string;
  /** Record the attempt in the audit log / verification history. */
  record?: boolean;
  ip?: string | null;
}

interface RegistryRow {
  id: string;
  package_id: string;
  payload_sha256: string;
  seen_count: number;
}

/**
 * Full server-side verification of a signature package against a real file.
 */
export async function verifySignedVideo(input: VerifyInput): Promise<SignatureVerificationResult> {
  const checks: SignatureCheck[] = [];
  const add = (name: string, passed: boolean, detail: string) => {
    checks.push({ name, passed, detail });
  };

  let pkg: SignaturePackage;
  try {
    pkg = JSON.parse(input.packageText) as SignaturePackage;
  } catch {
    return finish({
      ok: false,
      reason: "Invalid signature package: the file is not valid JSON.",
      checks,
      packageId: null,
      certificate: null,
      videoSha256: null,
      videoSize: null,
      signerUserId: null,
      signerUsername: null,
      certificateFingerprint: null,
      signedAt: null,
      replay: null,
    });
  }

  // 1. Re-hash the actual file (never the package's claim).
  let actual: { sha256: string; size: number };
  try {
    actual = await sha256File(input.videoPath);
  } catch {
    return finish({
      ok: false,
      reason: "The video file could not be read.",
      checks,
      packageId: pkg.packageId ?? null,
      certificate: null,
      videoSha256: null,
      videoSize: null,
      signerUserId: pkg.signer?.userId ?? null,
      signerUsername: pkg.signer?.username ?? null,
      certificateFingerprint: pkg.signer?.certificateFingerprint ?? null,
      signedAt: pkg.signedAt ? Date.parse(pkg.signedAt) : null,
      replay: null,
    });
  }

  add(
    "Video re-hashed on server",
    true,
    `SHA-256 ${actual.sha256.slice(0, 24)}… over ${actual.size} bytes read from disk.`
  );

  // 2. Local cryptographic verification (hash binding + ECDSA signature).
  const cryptoResult = await verifySignaturePackage(pkg, actual);
  for (const check of cryptoResult.checks) add(check.name, check.passed, check.detail);

  if (!cryptoResult.ok) {
    return finish({
      ok: false,
      reason: cryptoResult.reason,
      checks,
      packageId: pkg.packageId ?? null,
      certificate: null,
      videoSha256: actual.sha256,
      videoSize: actual.size,
      signerUserId: pkg.signer?.userId ?? null,
      signerUsername: pkg.signer?.username ?? null,
      certificateFingerprint: pkg.signer?.certificateFingerprint ?? null,
      signedAt: cryptoResult.signedAt,
      replay: null,
    });
  }

  // 3. Certificate registration + ownership binding (identity authentication).
  const certRow = getCertificateByFingerprint(cryptoResult.certificate!.fingerprint);
  if (!certRow) {
    add("Certificate registered locally", false, "The signing certificate is not registered in this application.");
    return finish({
      ok: false,
      reason: "Signing certificate is not registered, so the identity cannot be authenticated.",
      checks,
      packageId: pkg.packageId,
      certificate: null,
      videoSha256: actual.sha256,
      videoSize: actual.size,
      signerUserId: pkg.signer.userId,
      signerUsername: pkg.signer.username,
      certificateFingerprint: cryptoResult.certificate!.fingerprint,
      signedAt: cryptoResult.signedAt,
      replay: null,
    });
  }
  add("Certificate registered locally", true, `Certificate ${certRow.subject} (owner ${certRow.owner_username}).`);

  const ownerMatches = certRow.user_id === pkg.signer.userId;
  add(
    "Signer identity binding",
    ownerMatches,
    ownerMatches
      ? `Certificate is registered to "${certRow.owner_username}", matching the signed identity.`
      : `Package claims user ${pkg.signer.userId} but the certificate belongs to ${certRow.owner_username}.`
  );

  const keyMatches =
    certRow.public_key_fingerprint.toLowerCase() === pkg.signer.keyFingerprint.toLowerCase() &&
    certRow.public_key_fingerprint.toLowerCase() === cryptoResult.certificate!.publicKeyFingerprint.toLowerCase();
  add(
    "Key fingerprint binding",
    keyMatches,
    keyMatches
      ? "Signed key fingerprint matches the certificate and the registered key."
      : "Signed key fingerprint does not match the certificate."
  );

  // 4. Chain, expiry, revocation and purpose validation.
  let certificateValidation: CertificateValidationResult | null = null;
  try {
    certificateValidation = await validateCertificateRow(certRow, {
      purpose: "signing",
      userId: input.userId,
      requireTrusted: true,
    });
    add(
      "Certificate chain and status",
      certificateValidation.valid,
      certificateValidation.valid
        ? `Trusted by ${certificateValidation.trustedBy === "local-ca" ? "the local CA" : "an explicit trust entry"}.`
        : certificateValidation.reason
    );
  } catch (error) {
    add("Certificate chain and status", false, error instanceof Error ? error.message : "Validation failed.");
  }

  // 5. Replay / substitution registry.
  let replay: SignatureVerificationResult["replay"] = null;
  const digest = packagePayloadDigest(pkg, actual.sha256);
  const registryRow = get<RegistryRow>(
    "SELECT id, package_id, payload_sha256, seen_count FROM package_registry WHERE package_id = ?",
    [pkg.packageId]
  );

  if (registryRow && registryRow.payload_sha256 !== digest) {
    add(
      "Package replay protection",
      false,
      `Package id ${pkg.packageId} was already used with different content — replay or substitution attempt.`
    );
    replay = { seenBefore: true, samePayload: false };
  } else if (registryRow) {
    add(
      "Package replay protection",
      true,
      `Package previously seen ${registryRow.seen_count} time(s) with identical content (re-verification of an unchanged file).`
    );
    replay = { seenBefore: true, samePayload: true };
    run("UPDATE package_registry SET last_seen_at = ?, seen_count = seen_count + 1 WHERE id = ?", [
      Date.now(),
      registryRow.id,
    ]);
  } else {
    add("Package replay protection", true, "First time this package id has been seen.");
    run(
      `INSERT INTO package_registry (id, package_id, package_type, owner_user_id, payload_sha256, first_seen_at, last_seen_at, seen_count)
       VALUES (?, ?, 'signature', ?, ?, ?, ?, 1)`,
      [randomUUID(), pkg.packageId, pkg.signer.userId, digest, Date.now(), Date.now()]
    );
  }

  const allPassed = checks.every((check) => check.passed);
  const reason = allPassed
    ? "Signature valid."
    : (checks.find((check) => !check.passed)?.detail ?? "Verification failed.");

  return finish({
    ok: allPassed,
    reason,
    checks,
    packageId: pkg.packageId,
    certificate: certificateValidation,
    videoSha256: actual.sha256,
    videoSize: actual.size,
    signerUserId: pkg.signer.userId,
    signerUsername: certRow.owner_username ?? pkg.signer.username,
    certificateFingerprint: cryptoResult.certificate!.fingerprint,
    signedAt: cryptoResult.signedAt,
    replay,
  });

  function finish(result: Omit<SignatureVerificationResult, "overallStatus">): SignatureVerificationResult {
    const full: SignatureVerificationResult = { ...result, overallStatus: result.ok ? "valid" : "invalid" };
    if (input.record !== false) {
      run(
        `INSERT INTO verification_events (id, user_id, package_id, video_sha256, result, reason, checked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          randomUUID(),
          input.userId,
          full.packageId,
          full.videoSha256,
          full.ok ? "valid" : "invalid",
          full.reason.slice(0, 500),
          Date.now(),
        ]
      );
      audit({
        userId: input.userId,
        action: "video.verify",
        resourceType: "signature_package",
        resourceId: full.packageId,
        result: full.ok ? "success" : "failure",
        details: full.reason.slice(0, 400),
        ip: input.ip,
      });
    }
    return full;
  }
}

export interface StoreSignedVideoInput {
  userId: string;
  projectId?: string | null;
  /** multer temp file for the original video. */
  video: { path: string; originalname: string; size: number };
  packageText: string;
  ip?: string | null;
}

export interface StoredSignedVideo {
  record: SignedVideoRecord;
  verification: SignatureVerificationResult;
  signaturePath: string;
}

/**
 * Verifies a signed video and, only if verification succeeds, persists the
 * video and its signature package plus metadata.
 */
export async function storeSignedVideo(input: StoreSignedVideoInput): Promise<StoredSignedVideo> {
  const verification = await verifySignedVideo({
    userId: input.userId,
    videoPath: input.video.path,
    packageText: input.packageText,
    ip: input.ip,
  });

  if (!verification.ok) {
    await fsp.rm(input.video.path, { force: true });
    throw badRequest(`Refusing to store an unverifiable package: ${verification.reason}`, verification);
  }

  const pkg = JSON.parse(input.packageText) as SignaturePackage;
  const certRow = getCertificateByFingerprint(verification.certificateFingerprint ?? "");
  if (!certRow) throw badRequest("Signing certificate disappeared during verification.");

  const { relativePath: videoPath } = await commitUpload(
    input.video.path,
    PATHS.videos,
    pkg.video.filename || input.video.originalname
  );

  const signatureId = randomUUID();
  const signaturePath = toRelative(path.join(PATHS.signatures, `${signatureId}.fwsig`));
  await fsp.mkdir(PATHS.signatures, { recursive: true });
  await fsp.writeFile(path.join(PATHS.storage, ...signaturePath.split("/")), input.packageText, "utf8");

  const id = randomUUID();
  run(
    `INSERT INTO signed_videos
       (id, user_id, project_id, original_filename, file_path, sha256_hash, signature_path,
        certificate_id, package_id, file_size, signed_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.userId,
      input.projectId ?? null,
      pkg.video.filename || input.video.originalname,
      videoPath,
      verification.videoSha256 ?? "",
      signaturePath,
      certRow.id,
      pkg.packageId,
      verification.videoSize ?? input.video.size,
      verification.signedAt ?? Date.now(),
      Date.now(),
    ]
  );

  audit({
    userId: input.userId,
    action: "video.sign",
    resourceType: "signed_video",
    resourceId: id,
    result: "success",
    details: `Stored signed video "${pkg.video.filename}" (package ${pkg.packageId})`,
    ip: input.ip,
  });

  const record = toSignedRecord(getSignedVideoRow(id));
  return { record, verification, signaturePath };
}

interface SignedRow {
  id: string;
  user_id: string;
  project_id: string | null;
  original_filename: string;
  file_path: string;
  sha256_hash: string;
  signature_path: string;
  certificate_id: string | null;
  package_id: string;
  file_size: number;
  signed_at: number;
  created_at: number;
  signer_username?: string;
}

export function toSignedRecord(row: SignedRow): SignedVideoRecord {
  return {
    id: row.id,
    userId: row.user_id,
    projectId: row.project_id,
    originalFilename: row.original_filename,
    sha256Hash: row.sha256_hash,
    fileSize: row.file_size,
    certificateId: row.certificate_id,
    packageId: row.package_id,
    signedAt: row.signed_at,
    createdAt: row.created_at,
    signerUsername: row.signer_username,
  };
}

function getSignedVideoRow(id: string): SignedRow {
  const row = get<SignedRow>(
    `SELECT s.*, u.username AS signer_username FROM signed_videos s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
    [id]
  );
  if (!row) throw notFound("Signed video not found.");
  return row;
}

/** Lists signed videos owned by a user (or all, for the demo dashboard). */
export function listSignedVideos(userId?: string): SignedVideoRecord[] {
  const rows = userId
    ? all<SignedRow>(
        `SELECT s.*, u.username AS signer_username FROM signed_videos s JOIN users u ON u.id = s.user_id
          WHERE s.user_id = ? ORDER BY s.signed_at DESC`,
        [userId]
      )
    : all<SignedRow>(
        `SELECT s.*, u.username AS signer_username FROM signed_videos s JOIN users u ON u.id = s.user_id
          ORDER BY s.signed_at DESC`
      );
  return rows.map(toSignedRecord);
}

/** Reads a stored signed video/package with ownership enforcement. */
export function getOwnedSignedVideo(id: string, userId: string): SignedRow {
  const row = getSignedVideoRow(id);
  if (row.user_id !== userId) throw forbidden("That signed video belongs to another user.");
  return row;
}

export function signedVideoStream(row: SignedRow, kind: "video" | "signature"): { stream: fs.ReadStream; name: string } {
  const relative = kind === "video" ? row.file_path : row.signature_path;
  return {
    stream: openStorageStream(relative),
    name:
      kind === "video"
        ? sanitize(row.original_filename)
        : `${sanitize(path.basename(row.original_filename, path.extname(row.original_filename)))}.fwsig`,
  };
}

function sanitize(name: string): string {
  return downloadName(name, "video");
}

export async function deleteSignedVideo(id: string, userId: string): Promise<void> {
  const row = getSignedVideoRow(id);
  if (row.user_id !== userId) throw forbidden("That signed video belongs to another user.");
  run("DELETE FROM signed_videos WHERE id = ?", [id]);
  await deleteStorageFile(row.file_path);
  await deleteStorageFile(row.signature_path);
  audit({ userId, action: "video.delete_signed", resourceType: "signed_video", resourceId: id, result: "success" });
}

