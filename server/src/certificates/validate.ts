/**
 * Certificate validation — the single place where trust decisions are made.
 *
 * Used by:
 *   - signature verification (is this signer who they claim to be?),
 *   - recipient selection before encryption (MITM / key-substitution defence),
 *   - secure-channel handshakes,
 *   - the Certificate Manager UI.
 *
 * A certificate is only accepted when *all* of the following hold:
 *   1. it parses and its signature verifies against a configured trust anchor
 *      (the local CA) or it is explicitly trusted by the current user,
 *   2. it is inside its validity window (not expired, not yet valid),
 *   3. it is not in the local revocation registry,
 *   4. its key algorithm matches the intended purpose (ECDSA for signing,
 *      RSA for encryption),
 *   5. its public-key fingerprint matches the key registered for that identity.
 *
 * The result is reported structurally so the UI can show *which* check failed
 * rather than a bare "invalid".
 */

import * as x509 from "@peculiar/x509";
import { get } from "../db";
import { ensureLocalCa } from "./ca";
import { getCertificateByFingerprint, getCertificateRow, type CertificateRow } from "./issue";
import type { CertificatePurpose, CertificateValidationResult } from "../../../shared/types";
import { isWithinValidity, parseCertificate, type ParsedCertificate } from "../../../shared/certificates";
import { HttpError } from "../errors";

export interface ValidateOptions {
  /** Intended use — the key must be suitable for it. */
  purpose?: CertificatePurpose;
  /** Current user, used to look up explicit trust anchors. */
  userId?: string;
  /** Override the validation clock (tests). */
  now?: number;
  /** Require a trusted issuer (default `true`). */
  requireTrusted?: boolean;
}

function emptyResult(reason: string, partial: Partial<CertificateValidationResult> = {}): CertificateValidationResult {
  return {
    valid: false,
    trusted: false,
    trustedBy: null,
    purpose: null,
    expired: false,
    notYetValid: false,
    revoked: false,
    revocationReason: null,
    signatureValid: false,
    chainValid: false,
    subject: "",
    issuer: "",
    serialNumber: "",
    fingerprint: "",
    publicKeyFingerprint: "",
    keyType: "unknown",
    issuedAt: null,
    expiresAt: null,
    reason,
    ...partial,
  };
}

/**
 * Full validation of a certificate PEM against the local trust anchors and
 * revocation registry.
 */
export async function validateCertificatePem(
  pem: string,
  options: ValidateOptions = {}
): Promise<CertificateValidationResult> {
  const now = options.now ?? Date.now();
  const requireTrusted = options.requireTrusted !== false;

  let parsed: ParsedCertificate;
  try {
    parsed = await parseCertificate(pem);
  } catch (error) {
    return emptyResult(error instanceof Error ? error.message : "Certificate could not be parsed.");
  }

  const row = getCertificateByFingerprint(parsed.fingerprint);
  const ca = await ensureLocalCa();

  // 1. Signature / chain.
  let chainValid = false;
  try {
    const cert = new x509.X509Certificate(parsed.pem);
    const caCert = new x509.X509Certificate(ca.certPem);
    chainValid = await cert.verify({ publicKey: caCert.publicKey, date: new Date(now) });
    // A self-signed certificate "verifies" against itself; only count it when
    // the issuer really is our CA.
    if (chainValid && cert.issuer.replace(/\s/g, "") !== caCert.subject.replace(/\s/g, "")) {
      chainValid = false;
    }
  } catch {
    chainValid = false;
  }

  // 2. Validity window.
  const window = isWithinValidity(parsed, now);

  // 3. Revocation (registry first, then the cached status column).
  let revoked = false;
  let revocationReason: string | null = null;
  if (row) {
    const revocation = get<{ reason: string }>(
      "SELECT reason FROM revoked_certificates WHERE certificate_id = ?",
      [row.id]
    );
    if (revocation || row.status === "revoked") {
      revoked = true;
      revocationReason = revocation?.reason ?? row.revocation_reason ?? "unspecified";
    }
  } else {
    const bySerial = get<{ reason: string; certificate_id: string }>(
      `SELECT r.reason, r.certificate_id
         FROM revoked_certificates r
         JOIN certificates c ON c.id = r.certificate_id
        WHERE c.serial_number = ?`,
      [parsed.serialNumber]
    );
    if (bySerial) {
      revoked = true;
      revocationReason = bySerial.reason;
    }
  }

  // 4. Trust anchor.
  let trusted = false;
  let trustedBy: CertificateValidationResult["trustedBy"] = null;
  if (chainValid) {
    trusted = true;
    trustedBy = "local-ca";
  } else if (options.userId && row) {
    const explicit = get<{ id: string }>(
      "SELECT id FROM trusted_certificates WHERE user_id = ? AND certificate_id = ?",
      [options.userId, row.id]
    );
    if (explicit) {
      trusted = true;
      trustedBy = "explicit-trust";
    }
  }
  if (!trusted) {
    const selfSigned = parsed.subject.replace(/\s/g, "") === parsed.issuer.replace(/\s/g, "");
    trustedBy = selfSigned ? "self-signed" : "untrusted";
  }

  // 5. Purpose / key type.
  const keyType: CertificateValidationResult["keyType"] =
    parsed.publicKeyAlgorithm === "ec" ? "ec" : parsed.publicKeyAlgorithm === "rsa" ? "rsa" : "unknown";
  const purpose: CertificatePurpose | null =
    row?.purpose ?? (keyType === "rsa" ? "encryption" : keyType === "ec" ? "signing" : null);

  let purposeOk = true;
  let purposeDetail = "";
  if (options.purpose && options.purpose !== "ca" && options.purpose !== "external") {
    if (keyType === "unknown") {
      purposeOk = false;
      purposeDetail = "The certificate's public key algorithm is not supported.";
    } else if (options.purpose === "signing" && keyType !== "ec") {
      purposeOk = false;
      purposeDetail = "A signing certificate must contain an ECDSA key.";
    } else if (options.purpose === "encryption" && keyType !== "rsa") {
      purposeOk = false;
      purposeDetail = "An encryption certificate must contain an RSA key.";
    } else if (purpose && purpose !== options.purpose) {
      purposeOk = false;
      purposeDetail = `Certificate is registered for ${purpose}, not ${options.purpose}.`;
    }
  }

  // 6. Owner binding: the registered key must match the certificate key.
  let ownerOk = true;
  if (row?.key_pair_id) {
    const key = get<{ key_fingerprint: string }>("SELECT key_fingerprint FROM key_pairs WHERE id = ?", [
      row.key_pair_id,
    ]);
    ownerOk = Boolean(key && key.key_fingerprint.toLowerCase() === parsed.publicKeyFingerprint.toLowerCase());
  }

  const trustedOk = !requireTrusted || trusted;
  const valid = chainValid && window.valid && !revoked && purposeOk && ownerOk && trustedOk;

  const reason = !chainValid
    ? "Certificate is not issued by a trusted certificate authority."
    : window.expired
      ? `Certificate expired on ${new Date(parsed.notAfter).toISOString()}.`
      : window.notYetValid
        ? `Certificate is not valid before ${new Date(parsed.notBefore).toISOString()}.`
        : revoked
          ? `Certificate has been revoked (${revocationReason}).`
          : !purposeOk
            ? purposeDetail
            : !ownerOk
              ? "Certificate public key does not match the registered key for this identity."
              : !trustedOk
                ? "Certificate is not trusted by this application."
                : "Certificate is valid.";

  return {
    valid,
    trusted,
    trustedBy,
    purpose,
    expired: window.expired,
    notYetValid: window.notYetValid,
    revoked,
    revocationReason,
    signatureValid: chainValid,
    chainValid,
    subject: parsed.subject,
    issuer: parsed.issuer,
    serialNumber: parsed.serialNumber,
    fingerprint: parsed.fingerprint,
    publicKeyFingerprint: parsed.publicKeyFingerprint,
    keyType,
    issuedAt: parsed.notBefore,
    expiresAt: parsed.notAfter,
    reason,
  };
}

/** Convenience wrapper for a stored certificate row. */
export async function validateCertificateRow(
  row: CertificateRow,
  options: ValidateOptions = {}
): Promise<CertificateValidationResult> {
  const { readCertificatePem } = await import("./issue");
  const pem = await readCertificatePem(row);
  return validateCertificatePem(pem, options);
}

/**
 * Guard used before encrypting to a recipient: the certificate must be valid,
 * trusted, unexpired, unrevoked and actually usable for encryption *and* must
 * belong to the claimed user.
 */
export async function assertUsableForRecipient(
  certificateId: string,
  recipientUserId: string,
  options: ValidateOptions = {}
): Promise<{ row: CertificateRow; result: CertificateValidationResult }> {
  const row = getCertificateRow(certificateId);
  if (!row) throw new HttpError(404, "Recipient certificate not found.", "not_found");
  if (row.user_id !== recipientUserId) {
    throw new HttpError(403, "That certificate does not belong to the selected recipient.", "identity_mismatch");
  }
  const result = await validateCertificateRow(row, { ...options, purpose: "encryption", userId: recipientUserId });
  if (!result.valid) {
    throw new HttpError(422, `Recipient certificate rejected: ${result.reason}`, "certificate_rejected");
  }
  return { row, result };
}

/** Guard used before signing with a certificate. */
export async function assertUsableForSigning(
  certificateId: string,
  userId: string,
  options: ValidateOptions = {}
): Promise<{ row: CertificateRow; result: CertificateValidationResult }> {
  const row = getCertificateRow(certificateId);
  if (!row) throw new HttpError(404, "Signing certificate not found.", "not_found");
  if (row.user_id !== userId) {
    throw new HttpError(403, "That certificate does not belong to you.", "identity_mismatch");
  }
  const result = await validateCertificateRow(row, { ...options, purpose: "signing", userId });
  if (!result.valid) {
    throw new HttpError(422, `Signing certificate rejected: ${result.reason}`, "certificate_rejected");
  }
  return { row, result };
}
