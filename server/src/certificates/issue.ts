/**
 * Certificate issuance, import, lookup and revocation.
 *
 * Every certificate issued by the local CA is bound to a *registered public
 * key* (`key_pairs`), which is what prevents the classic public-key
 * substitution attack: an attacker cannot ask the CA for a certificate over
 * someone else's key, and a certificate whose public key does not match the
 * registered fingerprint is rejected during validation.
 */

import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import * as x509 from "@peculiar/x509";
import { randomUUID } from "node:crypto";
import { all, get, run, transaction } from "../db";
import { PATHS } from "../config";
import { ensureLocalCa } from "./ca";
import { toRelative } from "../storage";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { audit } from "../audit";
import type { CertificatePurpose, CertificateRecord, CertificateSource, CertificateStatus } from "../../../shared/types";
import { parseCertificate } from "../../../shared/certificates";

const DEFAULT_VALIDITY_DAYS = 365;
const MAX_VALIDITY_DAYS = 3650;

export interface CertificateRow {
  id: string;
  user_id: string;
  key_pair_id: string | null;
  subject: string;
  issuer: string;
  serial_number: string;
  public_key_fingerprint: string;
  fingerprint: string;
  certificate_path: string;
  purpose: CertificatePurpose;
  source: CertificateSource;
  status: CertificateStatus;
  issued_at: number;
  expires_at: number;
  created_at: number;
  revoked_at: number | null;
  revocation_reason: string | null;
  owner_username?: string;
}

export function toCertificateRecord(row: CertificateRow): CertificateRecord {
  return {
    id: row.id,
    userId: row.user_id,
    keyPairId: row.key_pair_id,
    subject: row.subject,
    issuer: row.issuer,
    serialNumber: row.serial_number,
    fingerprint: row.fingerprint,
    publicKeyFingerprint: row.public_key_fingerprint,
    purpose: row.purpose,
    source: row.source,
    status: row.status,
    issuedAt: row.issued_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    revocationReason: row.revocation_reason,
    ownerUsername: row.owner_username,
  };
}

function serialHex(byteLength = 16): string {
  const bytes = crypto.randomBytes(byteLength);
  bytes[0] = (bytes[0] & 0x7f) | 0x01;
  return bytes.toString("hex");
}

function derToBase64(buffer: ArrayBuffer): string {
  return Buffer.from(buffer).toString("base64");
}

export interface IssueCertificateInput {
  userId: string;
  username: string;
  email: string;
  keyPairId: string;
  purpose: "signing" | "encryption";
  validDays?: number;
  /**
   * Explicit validity window.  Only the security lab uses this (to create a
   * genuinely expired certificate for the expiry attack simulation); normal
   * issuance always derives the window from `validDays`.
   */
  notBefore?: Date;
  notAfter?: Date;
  ip?: string | null;
}

export interface IssuedCertificate {
  record: CertificateRecord;
  certificatePem: string;
  publicKey: string;
}

/**
 * Issues a CA-signed certificate for one of the caller's registered keys.
 * The public key is read from `key_pairs` — never from the request body.
 */
export async function issueUserCertificate(input: IssueCertificateInput): Promise<IssuedCertificate> {
  const keyPair = get<{
    id: string;
    user_id: string;
    key_type: string;
    algorithm: string;
    public_key: string;
    key_fingerprint: string;
    label: string;
  }>("SELECT id, user_id, key_type, algorithm, public_key, key_fingerprint, label FROM key_pairs WHERE id = ?", [
    input.keyPairId,
  ]);

  if (!keyPair) throw notFound("Key pair not found.");
  if (keyPair.user_id !== input.userId) throw forbidden("That key pair belongs to another user.");

  const expectedType = input.purpose;
  if (keyPair.key_type !== expectedType) {
    throw badRequest(
      `A ${expectedType} certificate requires a ${expectedType} key pair (this one is ${keyPair.key_type}).`
    );
  }

  const validDays = Math.min(Math.max(input.validDays ?? DEFAULT_VALIDITY_DAYS, 1), MAX_VALIDITY_DAYS);
  const ca = await ensureLocalCa();

  const spki = Buffer.from(keyPair.public_key, "base64");
  const publicKey = new x509.PublicKey(spki);

  const now = new Date();
  const notBefore = input.notBefore ?? new Date(now.getTime() - 5 * 60_000);
  const notAfter = input.notAfter ?? new Date(now.getTime() + validDays * 86_400_000);

  const subject = `CN=${input.username}, E=${input.email}, OU=${expectedType}, O=Framewright`;
  const usages =
    expectedType === "signing"
      ? x509.KeyUsageFlags.digitalSignature
      : x509.KeyUsageFlags.keyEncipherment | x509.KeyUsageFlags.dataEncipherment;

  const cert = await x509.X509CertificateGenerator.create({
    subject,
    issuer: ca.cert.subject,
    publicKey,
    signingKey: ca.privateKey,
    serialNumber: serialHex(),
    notBefore,
    notAfter,
    signingAlgorithm: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(usages, true),
      new x509.SubjectAlternativeNameExtension([{ type: "email", value: input.email }]),
      await x509.AuthorityKeyIdentifierExtension.create(ca.cert),
      await x509.SubjectKeyIdentifierExtension.create(publicKey),
    ],
  });

  const certPem = cert.toString("pem");
  const fingerprint = crypto.createHash("sha256").update(Buffer.from(cert.rawData)).digest("hex");
  const id = randomUUID();
  const fileName = `${id}.pem`;
  const absolute = path.join(PATHS.issued, fileName);
  await fsp.mkdir(PATHS.issued, { recursive: true });
  await fsp.writeFile(absolute, certPem, { mode: 0o644 });

  const issuedAt = notBefore.getTime();
  const expiresAt = notAfter.getTime();

  transaction(() => {
    run(
      `INSERT INTO certificates
         (id, user_id, key_pair_id, subject, issuer, serial_number, public_key_fingerprint,
          fingerprint, certificate_path, purpose, source, status, issued_at, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'local-ca', 'active', ?, ?, ?)`,
      [
        id,
        input.userId,
        keyPair.id,
        cert.subject,
        cert.issuer,
        cert.serialNumber,
        keyPair.key_fingerprint,
        fingerprint,
        toRelative(absolute),
        expectedType,
        issuedAt,
        expiresAt,
        Date.now(),
      ]
    );
  });

  audit({
    userId: input.userId,
    action: "certificate.issue",
    resourceType: "certificate",
    resourceId: id,
    result: "success",
    details: `${expectedType} certificate issued by the local CA for key ${keyPair.key_fingerprint.slice(0, 16)}…`,
    ip: input.ip,
  });

  return {
    record: toCertificateRecord(
      get<CertificateRow>("SELECT * FROM certificates WHERE id = ?", [id]) as CertificateRow
    ),
    certificatePem: certPem,
    publicKey: keyPair.public_key,
  };
}

export interface ImportCertificateInput {
  userId: string;
  pem: string;
  label?: string;
  ip?: string | null;
}

/**
 * Imports an external (or self-signed) certificate.
 * Imported certificates are stored with `source = 'external'` and are **not**
 * trusted by default — a user must explicitly add them to their trust list.
 */
export async function importCertificate(input: ImportCertificateInput): Promise<IssuedCertificate> {
  let parsed;
  try {
    parsed = await parseCertificate(input.pem);
  } catch (error) {
    throw badRequest(error instanceof Error ? error.message : "Unable to parse the certificate.");
  }

  const existing = get<{ id: string; user_id: string }>(
    "SELECT id, user_id FROM certificates WHERE fingerprint = ?",
    [parsed.fingerprint]
  );
  if (existing) {
    if (existing.user_id === input.userId) throw conflict("You already imported this certificate.");
    throw conflict("This certificate is already registered by another user.");
  }

  const selfSigned = parsed.subject.replace(/\s/g, "") === parsed.issuer.replace(/\s/g, "");
  const source: CertificateSource = selfSigned ? "self-signed" : "external";
  const purpose: CertificatePurpose =
    parsed.publicKeyAlgorithm === "rsa" ? "encryption" : parsed.publicKeyAlgorithm === "ec" ? "signing" : "external";

  const id = randomUUID();
  const fileName = `${id}.pem`;
  const absolute = path.join(PATHS.issued, fileName);
  await fsp.mkdir(PATHS.issued, { recursive: true });
  await fsp.writeFile(absolute, parsed.pem, { mode: 0o644 });

  run(
    `INSERT INTO certificates
       (id, user_id, key_pair_id, subject, issuer, serial_number, public_key_fingerprint,
        fingerprint, certificate_path, purpose, source, status, issued_at, expires_at, created_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    [
      id,
      input.userId,
      parsed.subject,
      parsed.issuer,
      parsed.serialNumber,
      parsed.publicKeyFingerprint,
      parsed.fingerprint,
      toRelative(absolute),
      purpose,
      source,
      parsed.notBefore,
      parsed.notAfter,
      Date.now(),
    ]
  );

  audit({
    userId: input.userId,
    action: "certificate.import",
    resourceType: "certificate",
    resourceId: id,
    result: "success",
    details: `${source} certificate imported (${parsed.subject}). Not trusted until explicitly trusted.`,
    ip: input.ip,
  });

  return {
    record: toCertificateRecord(get<CertificateRow>("SELECT * FROM certificates WHERE id = ?", [id]) as CertificateRow),
    certificatePem: parsed.pem,
    publicKey: parsed.publicKey,
  };
}

/** Reads a certificate row by id (optionally scoped to a user). */
export function getCertificateRow(id: string, userId?: string): CertificateRow | undefined {
  const row = get<CertificateRow>(
    `SELECT c.*, u.username AS owner_username
       FROM certificates c
       JOIN users u ON u.id = c.user_id
      WHERE c.id = ?`,
    [id]
  );
  if (!row) return undefined;
  if (userId && row.user_id !== userId) return undefined;
  return row;
}

/** Reads a certificate row by its DER fingerprint. */
export function getCertificateByFingerprint(fingerprint: string): CertificateRow | undefined {
  return get<CertificateRow>(
    `SELECT c.*, u.username AS owner_username
       FROM certificates c
       JOIN users u ON u.id = c.user_id
      WHERE c.fingerprint = ?`,
    [fingerprint.toLowerCase()]
  );
}

/** Reads the PEM of a stored certificate. */
export async function readCertificatePem(row: CertificateRow): Promise<string> {
  return fsp.readFile(path.join(PATHS.storage, ...row.certificate_path.split("/")), "utf8");
}

/** Lists certificates of a user. */
export function listCertificates(userId: string): CertificateRow[] {
  return all<CertificateRow>(
    `SELECT c.*, u.username AS owner_username
       FROM certificates c
       JOIN users u ON u.id = c.user_id
      WHERE c.user_id = ?
      ORDER BY c.created_at DESC`,
    [userId]
  );
}

export interface RevokeInput {
  certificateId: string;
  userId: string;
  reason: string;
  ip?: string | null;
}

/**
 * Revokes a certificate.  Revocation is recorded both on the certificate row
 * and in `revoked_certificates` (the local revocation registry shown in the UI
 * and consulted during verification).
 */
export function revokeCertificate(input: RevokeInput): CertificateRow {
  const row = getCertificateRow(input.certificateId);
  if (!row) throw notFound("Certificate not found.");
  if (row.user_id !== input.userId) throw forbidden("You can only revoke your own certificates.");
  if (row.status === "revoked") throw conflict("That certificate is already revoked.");
  if (row.purpose === "ca") throw badRequest("The CA certificate cannot be revoked from the UI.");

  const now = Date.now();
  const reason = input.reason.trim().slice(0, 200) || "unspecified";

  transaction(() => {
    run("UPDATE certificates SET status = 'revoked', revoked_at = ?, revocation_reason = ? WHERE id = ?", [
      now,
      reason,
      row.id,
    ]);
    run(
      `INSERT INTO revoked_certificates (id, certificate_id, reason, revoked_at, revoked_by)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(certificate_id) DO UPDATE SET reason = excluded.reason, revoked_at = excluded.revoked_at`,
      [randomUUID(), row.id, reason, now, input.userId]
    );
  });

  audit({
    userId: input.userId,
    action: "certificate.revoke",
    resourceType: "certificate",
    resourceId: row.id,
    result: "success",
    details: `Revoked ${row.subject} — reason: ${reason}`,
    ip: input.ip,
  });

  return getCertificateRow(row.id) as CertificateRow;
}

/** Marks expired certificates as `expired` (called on a timer and at boot). */
export function refreshExpiredCertificates(): number {
  return run(
    "UPDATE certificates SET status = 'expired' WHERE status = 'active' AND expires_at < ?",
    [Date.now()]
  ).changes;
}

/** Revocation registry rows for the UI. */
export function listRevocations(): {
  id: string;
  certificate_id: string;
  reason: string;
  revoked_at: number;
  subject: string;
  serial_number: string;
}[] {
  return all(
    `SELECT r.id, r.certificate_id, r.reason, r.revoked_at, c.subject, c.serial_number
       FROM revoked_certificates r
       JOIN certificates c ON c.id = r.certificate_id
      ORDER BY r.revoked_at DESC`
  );
}
