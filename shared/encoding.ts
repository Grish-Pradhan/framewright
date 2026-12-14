/**
 * Encoding helpers shared by the browser UI and the backend.
 *
 * Deliberately implemented on top of `btoa`/`atob` (available in every modern
 * browser *and* Node.js) so that no bundler-specific `Buffer` polyfill is
 * required and the exact same code path runs on both sides.
 */

/** Incrementally converts bytes to a base64 string without blowing the stack. */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000; // 32 KiB — safe for String.fromCharCode.apply
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode.apply(null, slice as unknown as number[]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Encodes bytes as standard (non-URL-safe) base64. */
export function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  return bytesToBase64(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
}

/**
 * Decodes standard base64.
 * Tolerates missing padding (a frequent source of friction when copying keys
 * between tools) but throws on structurally invalid input.
 */
export function fromBase64(base64: string): Uint8Array<ArrayBuffer> {
  const clean = base64.trim().replace(/[\r\n\s]/g, "");
  const remainder = clean.length % 4;
  if (remainder === 1) throw new Error("Invalid base64 string length.");
  const padded = remainder === 0 ? clean : clean + "=".repeat(4 - remainder);
  return base64ToBytes(padded);
}

/** Encodes bytes as lowercase hexadecimal. */
export function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (const byte of view) out += byte.toString(16).padStart(2, "0");
  return out;
}

/** Decodes a hex string (case-insensitive, ignores whitespace and `0x`). */
export function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim().replace(/^0x/i, "").replace(/[\s:-]/g, "");
  if (clean.length % 2 !== 0) throw new Error("Invalid hex string length.");
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    const pair = clean.slice(i * 2, i * 2 + 2);
    if (!/^[0-9a-fA-F]{2}$/.test(pair)) throw new Error(`Invalid hex byte at position ${i * 2}.`);
    bytes[i] = parseInt(pair, 16);
  }
  return bytes;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

/** UTF-8 encodes a string. */
export function toUtf8(text: string): Uint8Array<ArrayBuffer> {
  return utf8Encoder.encode(text);
}

/** UTF-8 decodes bytes. */
export function fromUtf8(bytes: ArrayBuffer | Uint8Array): string {
  return utf8Decoder.decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
}

/** Concatenates byte arrays into one new array. */
export function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Reads a big-endian uint32 from a byte array. */
export function readUInt32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
  );
}

/** Writes a big-endian uint32 into a byte array. */
export function writeUInt32BE(value: number, target: Uint8Array, offset: number): void {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new Error(`Value ${value} is not a valid uint32.`);
  }
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

/** Formats a fingerprint for display: lowercase hex grouped in 4-char blocks. */
export function formatFingerprint(hex: string): string {
  return (hex.match(/.{1,4}/g) ?? []).join(" ").toUpperCase();
}
