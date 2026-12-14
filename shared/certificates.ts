/**
 * X.509 helpers shared by the browser and the backend.
 *
 * Certificate *crypto* checks (signature over TBS bytes, key extraction,
 * fingerprints, validity window) live here so that the UI can independently
 * re-verify a certificate rather than blindly trusting what the server told it.
 * Trust decisions that need database state (revocation lists, explicit trust
 * anchors) are made by the backend and reported alongside.
 */

// @peculiar/x509 v3 resolves its crypto provider through `tsyringe`, which
// needs the standard `Reflect` metadata polyfill installed first.  Importing it
// here means every consumer (browser bundle, backend, tests) gets it without
// having to remember.
import "reflect-metadata";
import * as x509 from "@peculiar/x509";
import { fromUtf8, toHex } from "./encoding";
import { publicKeyFingerprint } from "./hashes";

export interface ParsedCertificate {
  pem: string;
  der: Uint8Array;
  subject: string;
  issuer: string;
  serialNumber: string;
  /** SHA-256 over the certificate DER, lowercase hex. */
  fingerprint: string;
  /** SHA-256 over the SubjectPublicKeyInfo DER, lowercase hex. */
  publicKeyFingerprint: string;
  /** base64 SubjectPublicKeyInfo. */
  publicKey: string;
  publicKeyAlgorithm: "ec" | "rsa" | "unknown";
  /** ECDSA curve name or RSA modulus length, when available. */
  keyDetail: string | null;
  notBefore: number;
  notAfter: number;
  isCa: boolean;
}

function normalizePem(pem: string): string {
  const trimmed = pem.trim();
  if (/^(-----BEGIN|-----END)/.test(trimmed)) return trimmed;
  // Accept bare base64 DER and re-wrap it.
  return `-----BEGIN CERTIFICATE-----\n${trimmed.replace(/[\r\n\s]/g, "").replace(/(.{64})/g, "$1\n").trim()}\n-----END CERTIFICATE-----`;
}

/** Parses an X.509 certificate from PEM (or bare base64/DER text). */
export async function parseCertificate(pem: string): Promise<ParsedCertificate> {
  const normalized = normalizePem(pem);
  let cert: x509.X509Certificate;
  try {
    cert = new x509.X509Certificate(normalized);
  } catch (error) {
    throw new Error(
      `Unable to parse certificate: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const der = new Uint8Array(cert.rawData);
  const spki = new Uint8Array(cert.publicKey.rawData);

  let algorithm: ParsedCertificate["publicKeyAlgorithm"] = "unknown";
  let keyDetail: string | null = null;
  const alg = cert.publicKey.algorithm as {
    name?: string;
    namedCurve?: string;
    modulusLength?: number;
  };
  const algName = alg.name ?? "";
  if (algName === "ECDSA") {
    algorithm = "ec";
    keyDetail = alg.namedCurve ?? null;
  } else if (algName === "RSASSA-PKCS1-v1_5" || algName === "RSA-OAEP" || algName === "RSA-PSS") {
    algorithm = "rsa";
    keyDetail = alg.modulusLength ? `${alg.modulusLength}-bit` : null;
  }

  const basicConstraints = cert.getExtension<x509.BasicConstraintsExtension>(x509.BasicConstraintsExtension);

  return {
    pem: cert.toString("pem"),
    der,
    subject: cert.subject,
    issuer: cert.issuer,
    serialNumber: cert.serialNumber,
    fingerprint: toHex(await cert.getThumbprint("SHA-256")),
    publicKeyFingerprint: await publicKeyFingerprint(spki),
    publicKey: bufferToBase64(spki),
    publicKeyAlgorithm: algorithm,
    keyDetail,
    notBefore: cert.notBefore.getTime(),
    notAfter: cert.notAfter.getTime(),
    isCa: basicConstraints?.ca ?? false,
  };
}

function bufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/**
 * Verifies that `certificate` was signed by `issuerCertificate`.
 * Returns `false` (rather than throwing) for malformed input so callers can
 * report a clean verification failure.
 */
export async function verifyCertificateSignature(
  certificate: x509.X509Certificate | string,
  issuerCertificate: x509.X509Certificate | string
): Promise<boolean> {
  try {
    const cert = typeof certificate === "string" ? new x509.X509Certificate(normalizePem(certificate)) : certificate;
    const issuer = typeof issuerCertificate === "string" ? new x509.X509Certificate(normalizePem(issuerCertificate)) : issuerCertificate;
    return await cert.verify({ publicKey: issuer.publicKey, date: new Date() });
  } catch {
    return false;
  }
}

/** Checks whether `cert` is within its validity window at `at` (defaults to now). */
export function isWithinValidity(parsed: Pick<ParsedCertificate, "notBefore" | "notAfter">, at: number = Date.now()): {
  valid: boolean;
  expired: boolean;
  notYetValid: boolean;
} {
  const expired = at > parsed.notAfter;
  const notYetValid = at < parsed.notBefore;
  return { valid: !expired && !notYetValid, expired, notYetValid };
}

/**
 * Imports a subject public key from a base64 SPKI with the algorithm required
 * for signature verification (`ECDSA/SHA-256`).
 */
export async function importVerificationKey(spkiBase64: string): Promise<CryptoKey> {
  const bytes = Uint8Array.from(atob(spkiBase64), (c) => c.charCodeAt(0));
  const parsed = await parseSpkiAlgorithm(bytes);
  if (parsed.algorithm === "ec") {
    return crypto.subtle.importKey(
      "spki",
      bytes.slice().buffer,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
  }
  if (parsed.algorithm === "rsa") {
    return crypto.subtle.importKey(
      "spki",
      bytes.slice().buffer,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
  }
  throw new Error("Unsupported public key algorithm for signature verification.");
}

/** Best-effort algorithm detection from a raw SPKI without full parsing. */
async function parseSpkiAlgorithm(der: Uint8Array): Promise<{ algorithm: "ec" | "rsa" | "unknown" }> {
  try {
    const publicKey = new x509.PublicKey(der.slice().buffer);
    const name = (publicKey.algorithm as { name?: string }).name ?? "";
    if (name === "ECDSA") return { algorithm: "ec" };
    if (name === "RSASSA-PKCS1-v1_5" || name === "RSA-OAEP" || name === "RSA-PSS") return { algorithm: "rsa" };
    return { algorithm: "unknown" };
  } catch {
    // Fall back to a coarse OID sniff if parsing failed.
    const text = fromUtf8(der).includes("\x2a\x86\x48\x86\xf7\x0d\x01\x01") ? "rsa" : "unknown";
    return { algorithm: text === "rsa" ? "rsa" : "unknown" };
  }
}

/**
 * Derives the human-readable purpose of a certificate from its key type and
 * key usage extension.  Signing certificates carry an ECDSA P-256 key with the
 * digitalSignature key usage; encryption certificates carry an RSA key with
 * keyEncipherment.
 */
export function inferPurpose(cert: x509.X509Certificate): "signing" | "encryption" | "unknown" {
  const algName = (cert.publicKey.algorithm as { name?: string }).name ?? "";
  const keyUsages = cert.getExtension<x509.KeyUsagesExtension>(x509.KeyUsagesExtension);
  const usages = keyUsages?.usages ?? 0;
  const hasDigitalSignature = Boolean(usages & x509.KeyUsageFlags.digitalSignature);
  const hasKeyEncipherment = Boolean(usages & x509.KeyUsageFlags.keyEncipherment);

  if (algName === "ECDSA" && hasDigitalSignature) return "signing";
  if (algName === "ECDSA") return "signing";
  if (algName === "RSA-OAEP" || algName === "RSASSA-PKCS1-v1_5" || algName === "RSA-PSS") {
    return hasKeyEncipherment || !hasDigitalSignature ? "encryption" : "encryption";
  }
  return "unknown";
}

/** Re-exports so callers do not need to depend on @peculiar/x509 directly. */
export { x509 };
