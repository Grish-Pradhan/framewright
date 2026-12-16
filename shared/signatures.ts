/**
 * Digital signature package creation and verification.
 *
 * The signed object is a *canonical JSON payload* binding:
 *   - the exact video hash and size,
 *   - a unique package id, timestamp and nonce,
 *   - the signing identity (user, key fingerprint, certificate fingerprint and
 *     serial number),
 *   - optional context (project id/name).
 *
 * The certificate itself travels inside the package but is *not* signed
 * directly — instead its fingerprint is inside the signed payload, so an
 * attacker cannot swap in a different certificate without invalidating the
 * signature.
 *
 * Signature algorithm: ECDSA P-256 with SHA-256, raw r‖s encoding (64 bytes),
 * which is what WebCrypto produces natively on both browser and Node.
 */

import { canonicalize } from "./canonical";
import { SIGNATURE_ENCODING, SIGNING_ALGORITHM as SIGNATURE_ALGORITHM, SIGNATURE_PACKAGE_FORMAT, SIGNATURE_PACKAGE_VERSION } from "./constants";
import { fromBase64, toBase64, toUtf8 } from "./encoding";
import { importVerificationKey, parseCertificate, type ParsedCertificate } from "./certificates";
import { sha256Hex } from "./hashes";

export interface SignerIdentity {
  userId: string;
  username: string;
  /** SHA-256 hex of the signing public key (SPKI). */
  keyFingerprint: string;
  certificateId: string | null;
  /** SHA-256 hex of the signing certificate DER. */
  certificateFingerprint: string;
  certificateSerial: string;
  certificateSubject: string;
  certificatePem: string;
}

export interface SignaturePackageContext {
  projectId?: string | null;
  projectName?: string | null;
  purpose?: string;
}

export interface SignaturePackage {
  format: typeof SIGNATURE_PACKAGE_FORMAT;
  version: typeof SIGNATURE_PACKAGE_VERSION;
  packageId: string;
  video: {
    filename: string;
    size: number;
    sha256: string;
  };
  signature: {
    algorithm: typeof SIGNATURE_ALGORITHM;
    encoding: typeof SIGNATURE_ENCODING;
    value: string; // base64 raw r‖s
  };
  signer: SignerIdentity;
  signedAt: string; // ISO-8601 with milliseconds
  context: SignaturePackageContext;
  nonce: string; // base64 16 random bytes
}

/** The exact subset of a package that is covered by the digital signature. */
export type SignatureSignablePayload = Pick<
  SignaturePackage,
  "format" | "version" | "packageId" | "video" | "signer" | "signedAt" | "context" | "nonce"
>;

export function signatureSignablePayload(pkg: SignatureSignablePayload): string {
  return canonicalize({
    format: pkg.format,
    version: pkg.version,
    packageId: pkg.packageId,
    video: pkg.video,
    signer: pkg.signer,
    signedAt: pkg.signedAt,
    context: pkg.context,
    nonce: pkg.nonce,
  });
}

export interface CreateSignaturePackageInput {
  packageId: string;
  filename: string;
  sha256: string;
  size: number;
  signer: SignerIdentity;
  /** Non-extractable ECDSA P-256 private key held only by the signer. */
  signingKey: CryptoKey;
  context?: SignaturePackageContext;
  now?: Date;
}

/** Random 16 bytes as base64 (used as signature-package nonce). */
export function randomNonceBase64(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return toBase64(bytes);
}

/** Creates a signature package over a video hash. */
export async function createSignaturePackage(input: CreateSignaturePackageInput): Promise<SignaturePackage> {
  const signedAt = (input.now ?? new Date()).toISOString();
  const payload: SignatureSignablePayload = {
    format: SIGNATURE_PACKAGE_FORMAT,
    version: SIGNATURE_PACKAGE_VERSION,
    packageId: input.packageId,
    video: { filename: input.filename, size: input.size, sha256: input.sha256 },
    signer: input.signer,
    signedAt,
    context: {
      projectId: input.context?.projectId ?? null,
      projectName: input.context?.projectName ?? null,
      purpose: input.context?.purpose ?? "video-authenticity",
    },
    nonce: randomNonceBase64(),
  };

  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    input.signingKey,
    toUtf8(signatureSignablePayload(payload))
  );

  return {
    format: SIGNATURE_PACKAGE_FORMAT,
    version: SIGNATURE_PACKAGE_VERSION,
    packageId: payload.packageId,
    video: payload.video,
    signature: {
      algorithm: SIGNATURE_ALGORITHM,
      encoding: SIGNATURE_ENCODING,
      value: toBase64(signature),
    },
    signer: payload.signer,
    signedAt: payload.signedAt,
    context: payload.context,
    nonce: payload.nonce,
  };
}

export interface SignaturePackageVerification {
  ok: boolean;
  reason: string;
  checks: { name: string; passed: boolean; detail: string }[];
  certificate: ParsedCertificate | null;
  packageId: string | null;
  signedAt: number | null;
  signerUserId: string | null;
  signerUsername: string | null;
  certificateFingerprint: string | null;
  videoSha256: string | null;
  videoSize: number | null;
}

/**
 * Cryptographic verification of a signature package against a video that has
 * *actually* been re-hashed by the caller.  The package's own claim about the
 * hash is never trusted — it is only compared with `actualSha256`.
 *
 * Trust/revocation checks require database state and are performed by the
 * backend; this function covers everything that is purely local.
 */
export async function verifySignaturePackage(
  pkg: SignaturePackage,
  actual: { sha256: string; size: number },
  options: { now?: Date } = {}
): Promise<SignaturePackageVerification> {
  const now = (options.now ?? new Date()).getTime();
  const checks: SignaturePackageVerification["checks"] = [];
  const add = (name: string, passed: boolean, detail: string) => {
    checks.push({ name, passed, detail });
  };

  const fail = (reason: string, cert: ParsedCertificate | null = null): SignaturePackageVerification => ({
    ok: false,
    reason,
    checks,
    certificate: cert,
    packageId: pkg?.packageId ?? null,
    signedAt: pkg?.signedAt ? Date.parse(pkg.signedAt) : null,
    signerUserId: pkg?.signer?.userId ?? null,
    signerUsername: pkg?.signer?.username ?? null,
    certificateFingerprint: pkg?.signer?.certificateFingerprint ?? null,
    videoSha256: pkg?.video?.sha256 ?? null,
    videoSize: pkg?.video?.size ?? null,
  });

  if (!pkg || typeof pkg !== "object") return fail("Invalid signature package: not a JSON object.");
  if (pkg.format !== SIGNATURE_PACKAGE_FORMAT) {
    add("Package format", false, `Unsupported package format "${String(pkg.format)}".`);
    return fail("Invalid signature package: unsupported format.");
  }
  add("Package format", true, `${SIGNATURE_PACKAGE_FORMAT} v${pkg.version}`);
  if (pkg.version !== SIGNATURE_PACKAGE_VERSION) {
    add("Package version", false, `Unsupported package version ${String(pkg.version)}.`);
    return fail("Invalid signature package: unsupported version.");
  }

  if (!pkg.video || typeof pkg.video.sha256 !== "string" || typeof pkg.video.size !== "number") {
    add("Package structure", false, "Missing or malformed video metadata.");
    return fail("Invalid signature package: malformed video metadata.");
  }
  if (!pkg.signer || !pkg.signature || typeof pkg.signature.value !== "string") {
    add("Package structure", false, "Missing signer or signature block.");
    return fail("Invalid signature package: missing signature data.");
  }

  // 1. Recompute the hash comparison (caller supplies the *real* hash).
  const actualHash = String(actual?.sha256 ?? "").toLowerCase();
  const actualSize = Number(actual?.size ?? -1);
  const hashMatches = pkg.video.sha256.toLowerCase() === actualHash;
  add("Video hash recomputed", hashMatches, hashMatches
    ? `SHA-256 matches the package (${actual.sha256.slice(0, 16)}…).`
    : `Package claims ${pkg.video.sha256.slice(0, 16)}… but the file hashes to ${actual.sha256.slice(0, 16)}….`);
  if (!hashMatches) return fail("Video has been modified since it was signed (hash mismatch).");

  const sizeMatches = pkg.video.size === actualSize;
  add("Video size", sizeMatches, sizeMatches
    ? `${actualSize} bytes match the package.`
    : `Package says ${pkg.video.size} bytes, file is ${actualSize} bytes.`);
  if (!sizeMatches) return fail("Video size does not match the signed package.");

  // 2. Parse the carried certificate and bind its fingerprints to the payload.
  let cert: ParsedCertificate;
  try {
    cert = await parseCertificate(pkg.signer.certificatePem);
  } catch (error) {
    add("Signer certificate", false, error instanceof Error ? error.message : "Unable to parse certificate.");
    return fail("Signature package carries an unreadable certificate.");
  }
  add("Signer certificate parsed", true, `${cert.subject} (serial ${cert.serialNumber})`);

  const certFpMatches = cert.fingerprint.toLowerCase() === pkg.signer.certificateFingerprint.toLowerCase();
  add("Certificate fingerprint bound", certFpMatches, certFpMatches
    ? "Certificate fingerprint matches the signed payload."
    : "Certificate fingerprint in the package differs from the signed payload.");
  if (!certFpMatches) return fail("Certificate substitution detected: fingerprint mismatch.", cert);

  const keyFpMatches = cert.publicKeyFingerprint.toLowerCase() === pkg.signer.keyFingerprint.toLowerCase();
  add("Public key fingerprint", keyFpMatches, keyFpMatches
    ? "Certificate key matches the signing identity."
    : "Certificate key does not match the recorded signing identity.");
  if (!keyFpMatches) return fail("Certificate public key does not match the signed identity.", cert);

  if (cert.publicKeyAlgorithm !== "ec") {
    add("Key algorithm", false, `Expected an ECDSA signing key, found ${cert.publicKeyAlgorithm.toUpperCase()}.`);
    return fail("Signing certificate does not contain an ECDSA key.", cert);
  }

  // 3. Verify the ECDSA signature over the canonical payload.
  let signatureOk = false;
  try {
    const verifyKey = await importVerificationKey(cert.publicKey);
    const payloadBytes = toUtf8(signatureSignablePayload(pkg));
    const signatureBytes = fromBase64(pkg.signature.value);
    if (signatureBytes.length !== 64) {
      add("Signature encoding", false, `Expected 64-byte r‖s signature, got ${signatureBytes.length} bytes.`);
    } else {
      signatureOk = await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        verifyKey,
        signatureBytes.slice().buffer,
        payloadBytes
      );
      add("ECDSA P-256 signature", signatureOk, signatureOk
        ? "Signature verifies against the certificate's public key."
        : "Signature does not verify against the certificate's public key.");
    }
  } catch (error) {
    add("ECDSA P-256 signature", false, error instanceof Error ? error.message : "Verification error.");
  }
  if (!signatureOk) return fail("Digital signature verification failed.", cert);

  // 4. Validity window (a signature made with an expired key is reported here;
  //    revocation and CA trust require server state and are checked there).
  const notAfter = cert.notAfter;
  const notBefore = cert.notBefore;
  const expired = now > notAfter;
  add("Certificate validity window", !expired, expired
    ? `Certificate expired on ${new Date(notAfter).toISOString()}.`
    : validWindowDetail(notBefore, notAfter));
  if (expired) return fail("Signing certificate has expired.", cert);

  const signedAtMs = Date.parse(pkg.signedAt);
  if (!Number.isFinite(signedAtMs)) {
    add("Signing timestamp", false, "Package timestamp is not a valid date.");
    return fail("Signature package has an invalid timestamp.", cert);
  }
  add("Signing timestamp", true, new Date(signedAtMs).toISOString());

  return {
    ok: true,
    reason: "Signature valid.",
    checks,
    certificate: cert,
    packageId: pkg.packageId,
    signedAt: signedAtMs,
    signerUserId: pkg.signer.userId,
    signerUsername: pkg.signer.username,
    certificateFingerprint: cert.fingerprint,
    videoSha256: actual.sha256,
    videoSize: actual.size,
  };
}

function validWindowDetail(notBefore: number, notAfter: number): string {
  return `Valid from ${new Date(notBefore).toISOString()} to ${new Date(notAfter).toISOString()}.`;
}

/** Convenience: SHA-256 hex of a Blob/File using WebCrypto-free streaming. */
export async function hashFileForSigning(file: Blob): Promise<{ sha256: string; size: number }> {
  const { sha256Blob } = await import("./hashes");
  return sha256Blob(file);
}

/** Verifies that a base64 signature decodes to the expected raw length. */
export function isRawEcdsaSignature(base64: string, bytes = 64): boolean {
  try {
    return fromBase64(base64).length === bytes;
  } catch {
    return false;
  }
}

/** Re-exported so tests can assert identical hashing behaviour. */
export { sha256Hex };
