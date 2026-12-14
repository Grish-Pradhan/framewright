/**
 * Test helpers: issues throwaway certificates with @peculiar/x509 so the
 * shared crypto modules can be exercised without a database or a running
 * server.  These certificates are never trusted by the application CA — they
 * exist purely for unit tests.
 */

import * as x509 from "@peculiar/x509";
import { publicKeyFingerprint } from "../../../shared/hashes";

export interface TestCertificate {
  pem: string;
  /** SHA-256 hex of the certificate DER. */
  fingerprint: string;
  /** SHA-256 hex of the SubjectPublicKeyInfo. */
  publicKeyFingerprint: string;
  serialNumber: string;
  subject: string;
  notBefore: number;
  notAfter: number;
  /** base64 SPKI of the certificate's public key. */
  publicKeyBase64: string;
  /** The private key matching the certificate (signing certs only). */
  privateKey: CryptoKey;
}

export interface IssueOptions {
  label: string;
  /** `signing` → ECDSA P-256 (self-signed with the matching private key). */
  purpose?: "signing" | "encryption";
  /** Days until expiry; pass a negative number to create an expired cert. */
  validDays?: number;
  now?: Date;
}

function serialHex(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Issues a self-signed test certificate.
 *
 * For `purpose: "signing"` the certificate is genuinely self-signed with an
 * ECDSA P-256 key pair, so signature verification works end to end.  For
 * `purpose: "encryption"` an RSA-OAEP key is placed in the certificate and an
 * ephemeral ECDSA key signs it (WebCrypto cannot sign with an RSA-OAEP key);
 * such certificates are only used for parsing/algorithm tests.
 */
export async function issueTestCertificate(options: IssueOptions): Promise<TestCertificate> {
  const now = options.now ?? new Date();
  const notBefore = new Date(now.getTime() - 60_000);
  const notAfter = new Date(now.getTime() + (options.validDays ?? 365) * 86_400_000);

  const isEncryption = options.purpose === "encryption";
  const keyPair = (await crypto.subtle.generateKey(
    isEncryption
      ? { name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }
      : { name: "ECDSA", namedCurve: "P-256" },
    true,
    isEncryption ? ["encrypt", "decrypt"] : ["sign", "verify"]
  )) as CryptoKeyPair;

  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey));

  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    name: `CN=${options.label}, O=Framewright Test`,
    keys: keyPair,
    notBefore,
    notAfter,
    serialNumber: serialHex(),
    signingAlgorithm: isEncryption
      ? { name: "ECDSA", hash: "SHA-256" }
      : { name: "ECDSA", hash: "SHA-256" },
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(
        isEncryption
          ? x509.KeyUsageFlags.keyEncipherment | x509.KeyUsageFlags.dataEncipherment
          : x509.KeyUsageFlags.digitalSignature,
        true
      ),
    ],
  });

  const der = new Uint8Array(cert.rawData);
  return {
    pem: cert.toString("pem"),
    fingerprint: toHex(new Uint8Array(await cert.getThumbprint("SHA-256"))),
    publicKeyFingerprint: await publicKeyFingerprint(spki),
    serialNumber: cert.serialNumber,
    subject: cert.subject,
    notBefore: cert.notBefore.getTime(),
    notAfter: cert.notAfter.getTime(),
    publicKeyBase64: toBase64(spki),
    privateKey: keyPair.privateKey,
  };
}
