/**
 * Recipient discovery and explicit trust management.
 *
 * `listRecipients` is the *only* way the encryption UI learns about a
 * recipient's public key: it returns a certificate that has already passed full
 * validation (chain → local CA, expiry, revocation, purpose, owner binding).
 * The client additionally re-validates the certificate with the CA's public
 * key before encrypting, so a compromised or spoofed API response still cannot
 * silently substitute an attacker's key.
 */

import { all, get, run } from "../db";
import { audit } from "../audit";
import { conflict, notFound } from "../errors";
import { validateCertificateRow, validateCertificatePem } from "../certificates/validate";
import { getCertificateRow, toCertificateRecord, type CertificateRow } from "../certificates/issue";
import { ensureLocalCa } from "../certificates/ca";
import type {
  CertificateDetails,
  CertificateValidationResult,
  RecipientInfo,
  TrustedCertificateRecord,
  UserSummary,
} from "../../../shared/types";

interface UserRow {
  id: string;
  username: string;
  email: string;
  created_at: number;
}

/** Users with at least one valid encryption certificate, for the encrypt UI. */
export async function listRecipients(currentUserId: string): Promise<RecipientInfo[]> {
  const candidates = all<UserRow>(
    `SELECT DISTINCT u.id, u.username, u.email, u.created_at
       FROM users u
       JOIN certificates c ON c.user_id = u.id
      WHERE c.purpose = 'encryption' AND c.status = 'active' AND c.source = 'local-ca' AND u.id != ?
        AND u.username NOT LIKE '\\_\\_lab\\_%' ESCAPE '\\'
      ORDER BY u.username ASC`,
    [currentUserId]
  );

  const recipients: RecipientInfo[] = [];
  for (const user of candidates) {
    // Prefer the newest valid encryption certificate.
    const rows = all<CertificateRow>(
      `SELECT * FROM certificates
        WHERE user_id = ? AND purpose = 'encryption' AND source = 'local-ca'
        ORDER BY created_at DESC`,
      [user.id]
    );
    for (const row of rows) {
      const validation = await validateCertificateRow(row, {
        purpose: "encryption",
        userId: currentUserId,
        requireTrusted: true,
      });
      if (!validation.valid) continue;
      const pem = await readPem(row);
      const details: CertificateDetails = {
        ...toCertificateRecord(row),
        certificatePem: pem,
        publicKey: get<{ public_key: string }>("SELECT public_key FROM key_pairs WHERE id = ?", [
          row.key_pair_id as string,
        ])?.public_key as string,
      };
      recipients.push({
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          createdAt: user.created_at,
        },
        encryptionCertificate: details,
        validation,
      });
      break; // one usable certificate per recipient is enough
    }
  }
  return recipients;
}

async function readPem(row: CertificateRow): Promise<string> {
  const { readCertificatePem } = await import("../certificates/issue");
  return readCertificatePem(row);
}

/** Users with at least one valid *signing* certificate (channel handshakes). */
export async function listSigningIdentities(currentUserId: string): Promise<RecipientInfo[]> {
  const candidates = all<UserRow>(
    `SELECT DISTINCT u.id, u.username, u.email, u.created_at
       FROM users u
       JOIN certificates c ON c.user_id = u.id
      WHERE c.purpose = 'signing' AND c.status = 'active' AND c.source = 'local-ca' AND u.id != ?
        AND u.username NOT LIKE '\\_\\_lab\\_%' ESCAPE '\\'
      ORDER BY u.username ASC`,
    [currentUserId]
  );

  const result: RecipientInfo[] = [];
  for (const user of candidates) {
    const rows = all<CertificateRow>(
      `SELECT * FROM certificates WHERE user_id = ? AND purpose = 'signing' AND source = 'local-ca' ORDER BY created_at DESC`,
      [user.id]
    );
    for (const row of rows) {
      const validation = await validateCertificateRow(row, {
        purpose: "signing",
        userId: currentUserId,
        requireTrusted: true,
      });
      if (!validation.valid) continue;
      result.push({
        user: { id: user.id, username: user.username, email: user.email, createdAt: user.created_at },
        encryptionCertificate: {
          ...toCertificateRecord(row),
          certificatePem: await readPem(row),
          publicKey: "",
        },
        validation,
      });
      break;
    }
  }
  return result;
}

/** Explicit trust anchors added by the current user. */
export function listTrustedCertificates(userId: string): TrustedCertificateRecord[] {
  return all<TrustedCertificateRecord & { subject: string; fingerprint: string }>(
    `SELECT t.id, t.user_id, t.certificate_id, t.trusted_at, c.subject, c.fingerprint
       FROM trusted_certificates t
       JOIN certificates c ON c.id = t.certificate_id
      WHERE t.user_id = ?
      ORDER BY t.trusted_at DESC`,
    [userId]
  );
}

/** Adds an imported certificate to the user's trust list. */
export function trustCertificate(userId: string, certificateId: string, ip?: string | null): void {
  const row = getCertificateRow(certificateId);
  if (!row) throw notFound("Certificate not found.");
  const existing = get<{ id: string }>(
    "SELECT id FROM trusted_certificates WHERE user_id = ? AND certificate_id = ?",
    [userId, certificateId]
  );
  if (existing) throw conflict("That certificate is already trusted.");
  run("INSERT INTO trusted_certificates (id, user_id, certificate_id, trusted_at) VALUES (?, ?, ?, ?)", [
    `tc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    userId,
    certificateId,
    Date.now(),
  ]);
  audit({
    userId,
    action: "certificate.trust",
    resourceType: "certificate",
    resourceId: certificateId,
    result: "success",
    details: `User explicitly trusted ${row.subject}`,
    ip,
  });
}

/** Removes an explicit trust anchor. */
export function untrustCertificate(userId: string, certificateId: string, ip?: string | null): void {
  const changes = run("DELETE FROM trusted_certificates WHERE user_id = ? AND certificate_id = ?", [
    userId,
    certificateId,
  ]).changes;
  if (changes === 0) throw notFound("That certificate is not in your trust list.");
  audit({
    userId,
    action: "certificate.untrust",
    resourceType: "certificate",
    resourceId: certificateId,
    result: "success",
    details: "Explicit trust removed",
    ip,
  });
}

/** Public CA + trust configuration for the UI (no private material). */
export async function getTrustAnchors(): Promise<{
  caId: string;
  caName: string;
  caCertificatePem: string;
  caFingerprint: string;
}> {
  const ca = await ensureLocalCa();
  return {
    caId: ca.id,
    caName: ca.name,
    caCertificatePem: ca.certPem,
    caFingerprint: ca.fingerprint,
  };
}

/** Validates an arbitrary certificate PEM on behalf of the current user. */
export async function validatePemForUser(
  userId: string,
  pem: string,
  purpose?: "signing" | "encryption"
): Promise<CertificateValidationResult> {
  return validateCertificatePem(pem, { userId, purpose, requireTrusted: true });
}
