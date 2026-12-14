/**
 * Identity discovery — joins three sources that must agree before any
 * security operation is allowed:
 *
 *   1. the server's certificate records (public, CA-issued),
 *   2. the browser key vault (non-extractable private keys),
 *   3. this session's account.
 *
 * A key/certificate pair is only usable when the certificate's `keyPairId`
 * matches a vault record owned by the current user — that is what stops a
 * UI from signing with a key whose certificate belongs to someone else.
 */

import { apiGet } from "./api";
import { listVaultKeys, type VaultKeyRecord } from "./vault";
import type { CertificateDetails } from "../../../shared/types";

export interface SigningIdentity {
  /** Active, CA-issued signing certificate (includes the PEM). */
  cert: CertificateDetails;
  /** Matching non-extractable ECDSA private key from the vault. */
  vault: VaultKeyRecord;
}

/** Finds an active signing certificate whose private key is in this browser. */
export async function discoverSigningIdentity(userId: string): Promise<SigningIdentity | null> {
  const [{ certificates }, vaultKeys] = await Promise.all([
    apiGet<{ certificates: CertificateDetails[] }>("/api/certificates"),
    listVaultKeys(userId),
  ]);

  const active = certificates.filter((cert) => cert.purpose === "signing" && cert.status === "active");
  for (const cert of active) {
    const key = vaultKeys.find(
      (record) => record.serverKeyId === cert.keyPairId && record.keyType === "signing"
    );
    if (key) return { cert, vault: key };
  }
  return null;
}

/** Lists my active signing certificates (even if the private key is elsewhere). */
export async function listActiveSigningCertificates(userId: string): Promise<CertificateDetails[]> {
  const { certificates } = await apiGet<{ certificates: CertificateDetails[] }>("/api/certificates");
  return certificates.filter(
    (cert) => cert.purpose === "signing" && cert.status === "active" && cert.userId === userId
  );
}
