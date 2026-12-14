/**
 * Hybrid video encryption (RSA-OAEP + AES-256-GCM).
 *
 * Wire format of a `.fwenc` package:
 *
 *   ┌───────────────────────────────────────────────────────────┐
 *   │ "FWENC001" (8 bytes)                                      │
 *   │ uint32-BE manifest length                                 │
 *   │ manifest (UTF-8 canonical JSON)                           │
 *   │ for each chunk: uint32-BE length ‖ AES-GCM ciphertext‖tag │
 *   └───────────────────────────────────────────────────────────┘
 *
 * Security properties:
 *  - A **fresh** AES-256-GCM key is generated for every package.
 *  - Each chunk uses a unique 12-byte nonce built from a random 8-byte prefix
 *    plus a big-endian 32-bit counter, so nonces never repeat under one key.
 *  - Every chunk is authenticated with additional authenticated data binding the
 *    chunk index and a SHA-256 digest of the *entire* manifest (including the
 *    sender's signature, when present).  Editing any manifest field changes the
 *    digest, which makes every subsequent chunk fail authentication.
 *  - The AES key is wrapped with the recipient's RSA-OAEP public key taken from
 *    an X.509 certificate, never from an unauthenticated field.
 *  - The plaintext's SHA-256 and length are recorded in the manifest and
 *    re-checked after decryption, so truncation/substitution is detected even
 *    if the attacker re-encrypts.
 *
 * The RSA-OAEP workflow deliberately provides **no forward secrecy**: anyone
 * holding the recipient's long-term private key can decrypt every package ever
 * addressed to them.  Forward secrecy is provided separately by the
 * authenticated ephemeral ECDH secure-channel protocol (`shared/session.ts`).
 */

import { canonicalize } from "./canonical";
import {
  DEFAULT_CHUNK_SIZE,
  ENCRYPTED_PACKAGE_FORMAT,
  ENCRYPTED_PACKAGE_MAGIC,
  ENCRYPTED_PACKAGE_VERSION,
  GCM_IV_BYTES,
  GCM_IV_PREFIX_BYTES,
  GCM_TAG_BITS,
  KEY_WRAPPING_ALGORITHM,
  VIDEO_ENCRYPTION_ALGORITHM,
} from "./constants";
import { fromBase64, readUInt32BE, toBase64, toUtf8, writeUInt32BE } from "./encoding";
import { sha256Blob } from "./hashes";

const MAGIC = new TextEncoder().encode(ENCRYPTED_PACKAGE_MAGIC);
const HEADER_BYTES = MAGIC.length + 4;

export interface PackageParty {
  userId: string;
  username: string;
  certificateId: string | null;
  certificateFingerprint: string | null;
  certificatePem: string | null;
}

export interface PackageRecipient extends PackageParty {
  /** SHA-256 hex of the recipient's *encryption* public key (SPKI). */
  keyFingerprint: string;
}

export interface EncryptedPackageManifest {
  format: typeof ENCRYPTED_PACKAGE_FORMAT;
  version: typeof ENCRYPTED_PACKAGE_VERSION;
  packageId: string;
  createdAt: string;
  sender: PackageParty;
  recipient: PackageRecipient;
  encryption: {
    algorithm: typeof VIDEO_ENCRYPTION_ALGORITHM;
    chunkSize: number;
    chunkCount: number;
    /** base64 8-byte random prefix; ‖ uint32-BE counter = per-chunk nonce. */
    ivPrefix: string;
    wrappedKey: { algorithm: typeof KEY_WRAPPING_ALGORITHM; value: string };
  };
  video: {
    filename: string;
    size: number;
    sha256: string;
    mediaType: string;
  };
  /** Present when the sender authenticated the package with their signing key. */
  signature?: {
    algorithm: "ECDSA-P256-SHA256";
    encoding: "ieee-p1363";
    value: string;
    signerUserId: string;
    signerCertificateFingerprint: string;
    signedAt: string;
  };
}

/** Canonical text used for signing (excludes the signature block itself). */
export function manifestSignableText(manifest: EncryptedPackageManifest): string {
  const { signature: _ignored, ...rest } = manifest;
  return canonicalize(rest);
}

/** Canonical text of the complete manifest — used as the chunk AAD digest input. */
export function manifestDigestText(manifest: EncryptedPackageManifest): string {
  return canonicalize(manifest);
}

function chunkNonce(ivPrefix: Uint8Array, index: number): Uint8Array<ArrayBuffer> {
  const nonce = new Uint8Array(GCM_IV_BYTES);
  nonce.set(ivPrefix, 0);
  writeUInt32BE(index, nonce, GCM_IV_PREFIX_BYTES);
  return nonce;
}

function chunkAad(digest: string, index: number, isFinal: boolean): Uint8Array<ArrayBuffer> {
  return toUtf8(`${digest}:${index}:${isFinal ? 1 : 0}`);
}

/** Imports an RSA-OAEP encryption public key from base64 SPKI. */
export async function importEncryptionKey(spkiBase64: string): Promise<CryptoKey> {
  const der = fromBase64(spkiBase64).slice().buffer;
  return crypto.subtle.importKey("spki", der, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
}

/** Imports an RSA-OAEP decryption private key from PKCS#8 bytes. */
export async function importDecryptionKey(pkcs8: ArrayBuffer): Promise<CryptoKey> {
  return crypto.subtle.importKey("pkcs8", pkcs8, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
}

export interface EncryptVideoPackageInput {
  video: Blob;
  packageId: string;
  sender: PackageParty;
  /** Recipient identity as bound by their certificate. */
  recipient: PackageRecipient;
  /** base64 SPKI of the recipient's encryption key, taken from their certificate. */
  recipientPublicKeySpki: string;
  /** Optional ECDSA P-256 signing key used to authenticate the sender. */
  senderSigningKey?: CryptoKey;
  filename?: string;
  mediaType?: string;
  chunkSize?: number;
  now?: Date;
  onProgress?: (progress: { phase: "hashing" | "encrypting"; progress: number; message: string }) => void;
}

export interface EncryptVideoPackageResult {
  manifest: EncryptedPackageManifest;
  blob: Blob;
}

/** Encrypts a video for one recipient and produces a complete `.fwenc` package. */
export async function encryptVideoPackage(input: EncryptVideoPackageInput): Promise<EncryptVideoPackageResult> {
  const { onProgress } = input;
  onProgress?.({ phase: "hashing", progress: 0, message: "Hashing video…" });
  const { sha256, size } = await sha256Blob(input.video);
  onProgress?.({ phase: "hashing", progress: 1, message: "Video hashed." });

  // 1. Fresh AES-256-GCM content key for this package only.
  const contentKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const rawKey = new Uint8Array(await crypto.subtle.exportKey("raw", contentKey));

  // 2. Wrap it with the recipient's RSA-OAEP public key (from their certificate).
  const recipientKey = await importEncryptionKey(input.recipientPublicKeySpki);
  const wrappedKey = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, recipientKey, rawKey.slice().buffer);
  rawKey.fill(0); // wipe plaintext key material

  // 3. Random per-package nonce prefix.
  const ivPrefix = new Uint8Array(GCM_IV_PREFIX_BYTES);
  crypto.getRandomValues(ivPrefix);

  const chunkSize = input.chunkSize && input.chunkSize > 0 ? input.chunkSize : DEFAULT_CHUNK_SIZE;
  const chunkCount = Math.max(1, Math.ceil(size / chunkSize));

  // 4. Build the manifest (unsigned), optionally sign it, then seal the chunks.
  const unsignedManifest: EncryptedPackageManifest = {
    format: ENCRYPTED_PACKAGE_FORMAT,
    version: ENCRYPTED_PACKAGE_VERSION,
    packageId: input.packageId,
    createdAt: (input.now ?? new Date()).toISOString(),
    sender: input.sender,
    recipient: input.recipient,
    encryption: {
      algorithm: VIDEO_ENCRYPTION_ALGORITHM,
      chunkSize,
      chunkCount,
      ivPrefix: toBase64(ivPrefix),
      wrappedKey: { algorithm: KEY_WRAPPING_ALGORITHM, value: toBase64(wrappedKey) },
    },
    video: {
      filename: input.filename ?? "video",
      size,
      sha256,
      mediaType: input.mediaType ?? (input.video.type || "application/octet-stream"),
    },
  };

  let manifest = unsignedManifest;
  if (input.senderSigningKey) {
    const signedAt = (input.now ?? new Date()).toISOString();
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      input.senderSigningKey,
      toUtf8(manifestSignableText(unsignedManifest))
    );
    manifest = {
      ...unsignedManifest,
      signature: {
        algorithm: "ECDSA-P256-SHA256",
        encoding: "ieee-p1363",
        value: toBase64(signature),
        signerUserId: input.sender.userId,
        signerCertificateFingerprint: input.sender.certificateFingerprint ?? "",
        signedAt,
      },
    };
  }

  const digestText = manifestDigestText(manifest);
  const manifestBytes = new TextEncoder().encode(manifestBytesText(manifest));

  // 5. Encrypt every chunk with a unique nonce and manifest-bound AAD.
  const parts: Uint8Array[] = [];
  const header = new Uint8Array(HEADER_BYTES);
  header.set(MAGIC, 0);
  writeUInt32BE(manifestBytes.length, header, MAGIC.length);
  parts.push(header, manifestBytes);

  for (let index = 0; index < chunkCount; index += 1) {
    const start = index * chunkSize;
    const end = Math.min(size, start + chunkSize);
    const isFinal = end >= size;
    const plain = new Uint8Array(await input.video.slice(start, end).arrayBuffer());
    const cipher = new Uint8Array(
      await crypto.subtle.encrypt(
        {
          name: "AES-GCM",
          iv: chunkNonce(ivPrefix, index),
          additionalData: chunkAad(digestText, index, isFinal),
          tagLength: GCM_TAG_BITS,
        },
        contentKey,
        plain.slice().buffer
      )
    );
    plain.fill(0);

    const framed = new Uint8Array(4 + cipher.length);
    writeUInt32BE(cipher.length, framed, 0);
    framed.set(cipher, 4);
    parts.push(framed);

    onProgress?.({
      phase: "encrypting",
      progress: (index + 1) / chunkCount,
      message: `Encrypting chunk ${index + 1}/${chunkCount}…`,
    });
  }

  // The AES content key is no longer needed for this operation.
  // (CryptoKey objects cannot be wiped, but the raw bytes above already were.)

  return { manifest, blob: new Blob(parts as BlobPart[], { type: "application/octet-stream" }) };
}

function manifestBytesText(manifest: EncryptedPackageManifest): string {
  return canonicalize(manifest);
}

export interface ParsedEncryptedPackage {
  manifest: EncryptedPackageManifest;
  /** Byte offset of the first chunk frame. */
  chunkOffset: number;
  blob: Blob;
}

/**
 * Parses only the header/manifest of a package (cheap enough to run before a
 * decrypt attempt so the UI can show recipient, sender and signature state).
 */
export async function readEncryptedPackage(blob: Blob): Promise<ParsedEncryptedPackage> {
  const header = new Uint8Array(await blob.slice(0, HEADER_BYTES).arrayBuffer());
  if (header.length < HEADER_BYTES) throw new Error("File is too small to be a Framewright encrypted package.");
  for (let i = 0; i < MAGIC.length; i += 1) {
    if (header[i] !== MAGIC[i]) throw new Error("Not a Framewright encrypted package (bad file signature).");
  }
  const manifestLength = readUInt32BE(header, MAGIC.length);
  if (manifestLength <= 0 || manifestLength > 1024 * 1024) {
    throw new Error("Encrypted package has an invalid manifest length.");
  }
  const manifestEnd = HEADER_BYTES + manifestLength;
  if (blob.size < manifestEnd) throw new Error("Encrypted package is truncated (manifest incomplete).");

  const manifestText = new TextDecoder().decode(await blob.slice(HEADER_BYTES, manifestEnd).arrayBuffer());
  let manifest: EncryptedPackageManifest;
  try {
    manifest = JSON.parse(manifestText) as EncryptedPackageManifest;
  } catch {
    throw new Error("Encrypted package manifest is not valid JSON.");
  }

  if (manifest.format !== ENCRYPTED_PACKAGE_FORMAT) {
    throw new Error(`Unsupported package format "${String(manifest.format)}".`);
  }
  if (manifest.version !== ENCRYPTED_PACKAGE_VERSION) {
    throw new Error(`Unsupported package version ${String(manifest.version)}.`);
  }

  return { manifest, chunkOffset: manifestEnd, blob };
}

export interface DecryptVideoPackageResult {
  blob: Blob;
  manifest: EncryptedPackageManifest;
  checks: { name: string; passed: boolean; detail: string }[];
}

export interface DecryptVideoPackageInput {
  packageBlob: Blob;
  /**
   * Recipient's RSA-OAEP private key as an already-imported CryptoKey.
   * Preferred: works with the non-extractable keys held in the browser vault,
   * which can never be exported to PKCS#8.
   */
  privateKey?: CryptoKey;
  /**
   * Alternative to `privateKey`: PKCS#8 DER bytes of the recipient's key
   * (imported as non-extractable for the duration of the call).
   */
  privateKeyPkcs8?: ArrayBuffer;
  /**
   * SHA-256 hex fingerprint of the key the caller believes they are using.
   * The manifest's recipient key fingerprint must match it, otherwise the
   * package was not addressed to this key.
   */
  expectedKeyFingerprint: string;
  /** When true, verifies the sender signature using `senderCertificatePem`. */
  verifySender?: boolean;
  senderCertificatePem?: string;
}

/**
 * Decrypts a `.fwenc` package and reports every check performed.
 * Throws a descriptive `Error` for the wrong key, a corrupted package or a
 * modified manifest — callers surface `error.message` directly to the user.
 */
export async function decryptVideoPackage(input: DecryptVideoPackageInput): Promise<DecryptVideoPackageResult> {
  const checks: DecryptVideoPackageResult["checks"] = [];
  const add = (name: string, passed: boolean, detail: string) => {
    checks.push({ name, passed, detail });
  };

  const { manifest, chunkOffset, blob } = await readEncryptedPackage(input.packageBlob);
  add("Package format", true, `FramewrightEncryptedPackage v${manifest.version}`);

  // 0. Identity binding: the package must be addressed to *this* key.
  const recipientFp = manifest.recipient?.keyFingerprint?.toLowerCase() ?? "";
  const expectedFp = input.expectedKeyFingerprint.toLowerCase();
  const addressedToUs = recipientFp === expectedFp;
  add("Recipient key binding", addressedToUs, addressedToUs
    ? `Package is addressed to key ${expectedFp.slice(0, 16)}…`
    : `Package is addressed to key ${recipientFp.slice(0, 16)}…, not this key.`);
  if (!addressedToUs) {
    throw new Error("This package is addressed to a different recipient key. Decryption refused.");
  }

  // 1. Unwrap the AES content key with the recipient's private key.
  if (!input.privateKey && !input.privateKeyPkcs8) {
    throw new Error("No recipient private key was supplied for decryption.");
  }
  const privateKey =
    input.privateKey ??
    (await crypto.subtle.importKey(
      "pkcs8",
      input.privateKeyPkcs8!,
      { name: "RSA-OAEP", hash: "SHA-256" },
      false,
      ["decrypt"]
    ));
  let contentKey: CryptoKey;
  let rawKey: Uint8Array;
  try {
    const wrapped = fromBase64(manifest.encryption.wrappedKey.value);
    rawKey = new Uint8Array(
      await crypto.subtle.decrypt({ name: "RSA-OAEP" }, privateKey, wrapped.slice().buffer)
    );
    contentKey = await crypto.subtle.importKey("raw", rawKey.slice().buffer, { name: "AES-GCM", length: 256 }, false, [
      "decrypt",
    ]);
    rawKey.fill(0);
    add("RSA-OAEP key unwrap", true, "AES content key unwrapped with the recipient private key.");
  } catch (error) {
    add("RSA-OAEP key unwrap", false, error instanceof Error ? error.message : "Key unwrap failed.");
    throw new Error("Decryption failed: the wrong private key was used, or the wrapped key was corrupted.");
  }

  // 2. Optional sender authentication.
  if (input.verifySender && manifest.signature) {
    const ok = await verifyPackageSenderSignature(manifest, input.senderCertificatePem);
    add("Sender signature", ok, ok
      ? "Package was authenticated by the sender's signing key."
      : "Sender signature could not be verified.");
  } else if (input.verifySender) {
    add("Sender signature", false, "Package carries no sender signature.");
  }

  // 3. Stream-decrypt every chunk with manifest-bound AAD.
  const digestText = manifestDigestText(manifest);
  const ivPrefix = fromBase64(manifest.encryption.ivPrefix);
  const parts: Uint8Array[] = [];
  let offset = chunkOffset;
  const declaredSize = manifest.video.size;
  const declaredChunks = manifest.encryption.chunkCount;

  try {
    for (let index = 0; index < declaredChunks; index += 1) {
      const lengthBytes = new Uint8Array(await blob.slice(offset, offset + 4).arrayBuffer());
      if (lengthBytes.length < 4) throw new Error("Encrypted package truncated while reading chunk length.");
      const cipherLength = readUInt32BE(lengthBytes, 0);
      if (cipherLength < GCM_TAG_BITS / 8 || cipherLength > 64 * 1024 * 1024) {
        throw new Error("Encrypted package contains an invalid chunk length.");
      }
      const start = offset + 4;
      const end = start + cipherLength;
      if (end > blob.size) throw new Error("Encrypted package truncated (missing chunk data).");

      const cipher = new Uint8Array(await blob.slice(start, end).arrayBuffer());
      const isFinal = index === declaredChunks - 1;
      const plain = new Uint8Array(
        await crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: chunkNonce(ivPrefix, index),
            additionalData: chunkAad(digestText, index, isFinal),
            tagLength: GCM_TAG_BITS,
          },
          contentKey,
          cipher.slice().buffer
        )
      );
      parts.push(plain);
      offset = end;
    }
    add("AES-256-GCM authentication", true, `${declaredChunks} chunk(s) authenticated and decrypted.`);
  } catch (error) {
    add("AES-256-GCM authentication", false, error instanceof Error ? error.message : "Authentication failed.");
    throw new Error(
      "Decryption failed: the encrypted data or package metadata has been modified (AES-GCM authentication tag mismatch)."
    );
  }

  const out = new Blob(parts as BlobPart[], { type: manifest.video.mediaType || "application/octet-stream" });

  // 4. Recompute the plaintext hash and length — never trust the manifest.
  const recomputed = await sha256Blob(out);
  const sizeOk = recomputed.size === declaredSize;
  const hashOk = recomputed.sha256.toLowerCase() === manifest.video.sha256.toLowerCase();
  add("Plaintext length", sizeOk, sizeOk
    ? `${recomputed.size} bytes as declared.`
    : `Expected ${declaredSize} bytes, got ${recomputed.size}.`);
  add("Plaintext SHA-256", hashOk, hashOk
    ? "Decrypted content matches the encrypted manifest."
    : `Expected ${manifest.video.sha256.slice(0, 16)}…, computed ${recomputed.sha256.slice(0, 16)}….`);
  if (!sizeOk || !hashOk) {
    throw new Error("Decryption produced content that does not match the package manifest.");
  }

  return { blob: out, manifest, checks };
}

/** Verifies the ECDSA signature over the manifest with the sender's certificate. */
export async function verifyPackageSenderSignature(
  manifest: EncryptedPackageManifest,
  senderCertificatePem?: string
): Promise<boolean> {
  const signature = manifest.signature;
  if (!signature) return false;
  const pem = senderCertificatePem ?? manifest.sender?.certificatePem ?? null;
  if (!pem) return false;
  try {
    const { parseCertificate, importVerificationKey } = await import("./certificates");
    const cert = await parseCertificate(pem);
    if (cert.fingerprint.toLowerCase() !== signature.signerCertificateFingerprint.toLowerCase()) return false;
    const key = await importVerificationKey(cert.publicKey);
    const { fromBase64: b64 } = await import("./encoding");
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      b64(signature.value).slice().buffer,
      new TextEncoder().encode(manifestSignableText(manifest))
    );
  } catch {
    return false;
  }
}

/** Re-exports used by the UI. */
export { GCM_IV_BYTES };
