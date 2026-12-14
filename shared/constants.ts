/**
 * Framewright Secure Studio — shared protocol constants and version identifiers.
 *
 * These values are part of the wire format of every package produced by the
 * application.  Changing any of them is a breaking protocol change and must be
 * accompanied by a package `version` bump and migration support.
 */

/** Magic number / file signature of an encrypted video package. */
export const ENCRYPTED_PACKAGE_MAGIC = "FWENC001";

/** Package format identifiers (written into every package manifest). */
export const SIGNATURE_PACKAGE_FORMAT = "FramewrightSignaturePackage";
export const ENCRYPTED_PACKAGE_FORMAT = "FramewrightEncryptedPackage";
export const PRIVATE_KEY_BACKUP_FORMAT = "FramewrightPrivateKeyBackup";
export const SECURE_CHANNEL_PROTOCOL = "FramewrightSecureChannel/1";

/** Current schema version of the signature package format. */
export const SIGNATURE_PACKAGE_VERSION = 1 as const;
/** Current schema version of the encrypted package format. */
export const ENCRYPTED_PACKAGE_VERSION = 1 as const;
/** Current schema version of the encrypted private-key backup format. */
export const PRIVATE_KEY_BACKUP_VERSION = 1 as const;

/** Signing algorithms implemented by the application. */
export const SIGNING_ALGORITHM = "ECDSA-P256-SHA256";
/** Signature encoding used by WebCrypto's ECDSA (raw r‖s, 64 bytes for P-256). */
export const SIGNATURE_ENCODING = "ieee-p1363";

/** Symmetric algorithm used for video encryption. */
export const VIDEO_ENCRYPTION_ALGORITHM = "AES-256-GCM";
/** Key-wrapping algorithm used for video encryption. */
export const KEY_WRAPPING_ALGORITHM = "RSA-OAEP-SHA256";

/** AES-GCM authentication tag length in bits. */
export const GCM_TAG_BITS = 128;
/** AES-GCM nonce length in bytes. */
export const GCM_IV_BYTES = 12;
/** Number of bytes of random prefix used to build unique per-chunk nonces. */
export const GCM_IV_PREFIX_BYTES = 8;
/** Default plaintext bytes encrypted per AES-GCM chunk. */
export const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024;
/** RSA-OAEP modulus length (bits) used for encryption key pairs. */
export const RSA_MODULUS_LENGTH = 3072;
/** PBKDF2 iterations used when wrapping an exported private key. */
export const BACKUP_PBKDF2_ITERATIONS = 600_000;
/** HKDF info string used for secure-channel session key derivation. */
export const SESSION_KDF_INFO = "FramewrightSecureChannel/v1/AES-256-GCM";

/** Human-readable disclaimer shown throughout the Security Studio. */
export const LOCAL_CA_DISCLAIMER =
  "This is a local demonstration Certificate Authority. Certificates issued by it are trusted only by this application on this machine; they do not establish globally trusted identities on the public internet.";
