/**
 * Hashing primitives.
 *
 * Small inputs (hashes, fingerprints, canonical payloads) use the Web Crypto
 * API's `subtle.digest`.  Large inputs (video files) are hashed *incrementally*
 * with the audited `@noble/hashes` SHA-256 implementation so that a multi-gigabyte
 * export never has to be materialised as a single `ArrayBuffer` in memory.
 */

import { sha256 as nobleSha256 } from "@noble/hashes/sha256";
import { fromUtf8, toHex, toUtf8 } from "./encoding";

/** SHA-256 of arbitrary bytes using WebCrypto. */
export async function sha256(bytes: ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  // Copy into a fresh ArrayBuffer to satisfy the BufferSource typing of
  // subtle.digest when handed a view over a larger buffer.
  const digest = await crypto.subtle.digest("SHA-256", data.slice().buffer);
  return new Uint8Array(digest);
}

/** SHA-256 of arbitrary bytes as lowercase hex. */
export async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  return toHex(await sha256(bytes));
}

/** SHA-256 of a UTF-8 string as lowercase hex. */
export async function sha256Utf8Hex(text: string): Promise<string> {
  return toHex(await sha256(toUtf8(text)));
}

export interface BlobHash {
  /** Lowercase hexadecimal SHA-256 of the full blob. */
  sha256: string;
  /** Exact number of bytes hashed. */
  size: number;
}

/**
 * Streams a `Blob`/`File` through SHA-256 in 1 MiB slices.
 * Works identically in browsers and Node.js (both expose `Blob.stream()`).
 */
export async function sha256Blob(blob: Blob): Promise<BlobHash> {
  const hash = nobleSha256.create();
  let size = 0;
  const reader = blob.stream().getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        hash.update(value);
        size += value.byteLength;
      }
    }
  } finally {
    reader.releaseLock();
  }
  return { sha256: toHex(hash.digest()), size };
}

/**
 * Streams bytes through SHA-256 (used when the source is a `Uint8Array` that we
 * want to hash without an extra copy).
 */
export function sha256BytesIncremental(chunks: Iterable<Uint8Array>): { digest: Uint8Array; size: number } {
  const hash = nobleSha256.create();
  let size = 0;
  for (const chunk of chunks) {
    hash.update(chunk);
    size += chunk.byteLength;
  }
  return { digest: hash.digest(), size };
}

/** SHA-256 of canonical JSON text produced by `canonicalize`. */
export async function hashCanonical(value: unknown): Promise<string> {
  const { canonicalize } = await import("./canonical");
  return sha256Utf8Hex(canonicalize(value));
}

/**
 * Public-key fingerprint: SHA-256 over the DER-encoded SubjectPublicKeyInfo,
 * lowercase hex.  This is the value shown in the UI and bound into signatures.
 */
export async function publicKeyFingerprint(spki: ArrayBuffer | Uint8Array): Promise<string> {
  return sha256Hex(spki);
}

/** Certificate fingerprint: SHA-256 over the DER-encoded certificate. */
export async function certificateFingerprint(der: ArrayBuffer | Uint8Array): Promise<string> {
  return sha256Hex(der);
}

/** Decodes a hex fingerprint produced by this module. */
export function isHex(value: string, bytes?: number): boolean {
  if (!/^[0-9a-f]+$/.test(value)) return false;
  if (bytes !== undefined) return value.length === bytes * 2;
  return value.length % 2 === 0;
}

/** Re-exported for callers that only import this module. */
export { fromUtf8 };
