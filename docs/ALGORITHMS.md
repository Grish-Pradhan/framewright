# Algorithm & Format Specifications

This document specifies exactly how each cryptographic operation in Framewright
Secure Studio works. The implementation lives in `shared/` (used identically by
the browser and the Node server) and `server/src/`.

All constants below come from `shared/constants.ts`.

---

## 1. Foundations

### 1.1 Canonical JSON (`shared/canonical.ts`)

Every signed or encrypted metadata object is serialized with a deterministic
canonicalizer before hashing or authenticated encryption:

- object keys sorted lexicographically by Unicode code unit,
- no insignificant whitespace,
- strings JSON-escaped with `"` delimiters,
- numbers emitted only when exactly representable (the protocol avoids
  non-integer numbers in signed material),
- `undefined` members omitted.

Both runtimes import the *same* function, so a signature produced in the
browser verifies on the server byte-for-byte.

### 1.2 Hashing (`shared/hashes.ts`)

SHA-256 via Web Crypto (`crypto.subtle.digest`), computed incrementally over
1 MiB slices of a `Blob`/`File` so multi-gigabyte videos never load fully into
memory. The same incremental helper (`@noble/hashes/sha256`) is used in Node
where `Blob` slicing is also available.

### 1.3 Key pairs

| Purpose | Algorithm | Where generated | Storage |
| --- | --- | --- | --- |
| Signing | ECDSA P-256 with SHA-256 | Browser Web Crypto | Non-extractable `CryptoKey` in IndexedDB `framewright-security` |
| Encryption | RSA-OAEP 3072-bit, SHA-256 | Browser Web Crypto | Non-extractable `CryptoKey` in IndexedDB `framewright-security` |

The server receives only the SPKI public key, the algorithm and a SHA-256
fingerprint of the SPKI. Private keys are never sent, logged or stored server-side
(the only server-held private-key material is an *optional* user-password-encrypted
PKCS#8 backup, see §6).

Signing and encryption keys are **always separate** — a signature key is never
used to wrap content keys and vice versa.

---

## 2. Authentication

### 2.1 Password hashing (`server/src/auth.ts`)

- **scrypt** (RFC 7914, Node core `crypto.scrypt`): N = 32768, r = 8, p = 1,
  16-byte random salt, 32-byte derived key (~32 MiB memory cost, ~100 ms).
- Stored format: `scrypt$N$r$p$<base64 salt>$<base64 hash>`.
- Verification uses `timingSafeEqual` on the derived keys.
- Passwords are never stored, logged or echoed; the API returns generic errors.

### 2.2 Sessions

- Login mints a 256-bit random opaque token.
- The database stores **only** `SHA-256(token)` — a leaked DB cannot be used
  as a session.
- The token travels exclusively in an `HttpOnly; SameSite=Strict; Path=/`
  cookie named `fw_session` (plus `Secure` when served over TLS).
- Every `/api/*` route except login/register/health runs behind
  `requireAuth`; authorization additionally checks that the resource's
  `user_id` equals the session's user.

---

## 3. Digital signatures (`.fwsig`)

Format: `FramewrightSignaturePackage` version `1`, a JSON document.

### 3.1 Signing (browser)

1. Stream the file → `sha256`, record `size` (bytes) and `filename`.
2. Build the payload:

```jsonc
{
  "format": "FramewrightSignaturePackage",
  "version": 1,
  "packageId": "<UUIDv4, random per package>",
  "video": { "filename": "clip.mp4", "size": 123456, "sha256": "<hex>" },
  "signer": {
    "userId": "…", "username": "…",
    "keyFingerprint": "<SHA-256 of signing SPKI, hex>",
    "certificateId": "…",
    "certificateFingerprint": "<SHA-256 of cert DER, hex>",
    "certificateSerial": "…", "certificateSubject": "CN=…",
    "certificatePem": "-----BEGIN CERTIFICATE-----…"
  },
  "signedAt": 1765700000000,          // ms since epoch
  "context": { "purpose": "video-authenticity" },
  "nonce": "<32 random bytes, hex>"    // makes every signature unique
}
```

3. Canonicalize the payload → UTF-8 bytes → SHA-256.
4. ECDSA P-256 sign with the non-extractable vault key; the signature is
   encoded raw `r‖s` (64 bytes, IEEE P1363) and base64'd — no DER ambiguity.
5. Append `"signature"` to the payload → the `.fwsig` file.

### 3.2 Verification (browser *and* server, independently)

Checks, in order — any failure rejects with a specific reason:

1. `format`/`version` recognized (unknown versions rejected).
2. **Hash recomputed from the file actually provided** — the package's own
   `video.sha256` claim is never trusted.
3. File size matches the package claim.
4. Signer certificate parses (X.509) and its SPKI fingerprint matches
   `signer.keyFingerprint` (stops certificate/key mismatch).
5. ECDSA signature verifies over the canonical payload.
6. Certificate validity window (`notBefore ≤ now ≤ notAfter`).
7. Certificate chains to an expected trust anchor; revocation list checked;
   purpose checked.
8. Replay registry: `packageId` previously seen with a **different** payload →
   rejected (same payload re-delivered → allowed but recorded).

The server performs all of these *again* on upload before storing anything;
the browser performs them again on download. The UI shows both result sets
separately and reports honestly if they disagree.

---

## 4. Hybrid video encryption (`.fwenc`)

Format: `FramewrightEncryptedPackage` version `1`, binary container with magic
`FWENC001`.

### 4.1 Layout

```
offset 0        8 bytes   magic "FWENC001"
offset 8        4 bytes   uint32 big-endian manifest length L
offset 12       L bytes   canonical JSON manifest (UTF-8)
offset 12+L     rest      chunk frames: [uint32 big-endian ciphertext length][ciphertext]…
```

### 4.2 Manifest (canonicalized, then signed)

```jsonc
{
  "format": "FramewrightEncryptedPackage", "version": 1,
  "packageId": "<UUIDv4>",
  "algorithm": "AES-256-GCM", "keyWrap": "RSA-OAEP-SHA256",
  "video": { "filename": "clip.mp4", "size": 123456, "sha256": "<plaintext hash, hex>" },
  "sender":   { "userId": "…", "username": "…", "certificateId": "…",
                "certificateFingerprint": "…", "certificatePem": "…" },
  "recipient":{ "userId": "…", "username": "…", "certificateId": "…",
                "certificateFingerprint": "…", "keyFingerprint": "<recipient RSA SPKI hash>" },
  "ivPrefix": "<8 random bytes, base64>",
  "chunkSize": 4194304,
  "createdAt": 1765700000000,
  "senderSignature": "<ECDSA r‖s over the manifest WITHOUT this field, base64>"
}
```

### 4.3 Encryption (sender's browser)

1. Generate a **fresh** AES-256 content key and a fresh 8-byte `ivPrefix`
   for this package (never reused across packages).
2. Stream the file in 4 MiB chunks; for chunk index `i`:
   - nonce = `ivPrefix (8 bytes) ‖ uint32BE(i)` → 12 bytes, unique per chunk,
   - AAD = `SHA-256(canonical manifest text) ‖ uint32BE(i) ‖ final-flag`
     (binds every chunk to this exact manifest),
   - AES-256-GCM encrypt with a 128-bit tag → frame.
3. Wrap the content key with the **recipient's** RSA-OAEP (SHA-256) public
   key; store the wrapped key (base64) in the manifest.
4. Sign the manifest (minus `senderSignature`) with the sender's ECDSA key.
5. Zero the raw key bytes when done.

### 4.4 Decryption (recipient's browser)

1. Parse header + manifest; verify magic and version.
2. Find a vault key whose fingerprint equals `manifest.recipient.keyFingerprint`
   — **a package addressed to another key is refused before any crypto runs.**
3. RSA-OAEP unwrap the content key with the non-extractable private key.
4. Verify `senderSignature` against `sender.certificatePem` (authenticity).
5. Per chunk: recompute the AAD, AES-256-GCM decrypt — a single flipped bit
   fails the tag.
6. Re-hash the decrypted plaintext and compare with `manifest.video.sha256`
   and size — the manifest is *never* trusted on its own.
7. Save the file and attest the decryption to the server (audit event).

**Honest limitation:** this scheme is confidential and authenticated but **not
forward-secret** (§5 explains why the Secure Channel is).

---

## 5. Secure Channel (`FramewrightSecureChannel/1`)

Goal: forward-secret, mutually authenticated messaging relayed by the local
server, which stores only signatures, ephemeral *public* keys and ciphertext.

### 5.1 Handshake (three messages, each signed by a long-term key)

1. **Initiation** (initiator → server → recipient)

```
transcript₁ = { protocol, sessionId, initiator{userId,username,certFingerprint,certPem},
                recipient{…}, initiatorEphemeralPublic, initiatorNonce, createdAt }
signature₁  = ECDSA_longterm_initiator( canonical(transcript₁) )
```

2. **Acceptance** (recipient verifies `signature₁` against the initiator's
   *certificate*, then)

```
transcript₂ = transcript₁ ‖ { recipientEphemeralPublic, recipientNonce, acceptedAt }
signature₂  = ECDSA_longterm_recipient( canonical(transcript₂) )
```

3. **Finalization** (initiator verifies `signature₂` against the recipient's
   certificate)

Both sides then compute:

```
shared    = ECDH_P256( myEphemeralPrivate, peerEphemeralPublic )   // 256 bits
salt      = utf8( sessionId ‖ initEphPub ‖ recEphPub ‖ initNonce ‖ recNonce )  // binds the whole handshake
sessionKey= HKDF-SHA-256( IKM=shared, salt=salt, info="FramewrightSecureChannel/v1/AES-256-GCM", L=32 )
```

The ephemeral private keys exist only in the tab's memory and are discarded
after the handshake — they are never persisted anywhere.

### 5.2 Messages

- AES-256-GCM, fresh 12-byte IV per message.
- AAD = `canonical({ protocol, sessionId, messageId, senderId, sequence })`.
- Server-side one-time rules: session IDs unique; initiate/accept/finalize each
  fire exactly once; message IDs unique per session; `sequence` must equal
  `last + 1` (gaps and replays rejected).

### 5.3 Forward secrecy claim

Compromising a participant's **long-term** key later reveals only future
signatures — it cannot decrypt recorded sessions, because those depend on
ephemeral private keys that no longer exist. This property is asserted only for
this protocol; RSA-OAEP video encryption (§4) explicitly does **not** have it.

---

## 6. Private-key backups (`FramewrightPrivateKeyBackup` v1)

Purpose: vault keys are non-extractable, so moving to another machine requires
a portable, password-protected backup.

1. Export the key as PKCS#8 (raw bytes, only while generating/restoring —
   zeroed immediately afterwards).
2. `salt` = 16 random bytes; `key = PBKDF2-SHA-256(password, salt, 600_000)`.
3. `iv` = 12 random bytes; AES-256-GCM encrypt the PKCS#8 bytes with
   **AAD = canonical(header)** where the header records format, version, kdf
   parameters, cipher, key type/algorithm/label, fingerprint and the SPKI
   public key. Tampering with any header field breaks authentication.
4. Output: JSON `{ format, version, header, kdf, cipher, iv, ciphertext }`.
5. Restore: re-derive the key, GCM-decrypt (wrong password or modified file
   fails closed), verify the embedded public key matches the header
   fingerprint, re-import as a **non-extractable** key.

---

## 7. Local PKI (`server/src/certificates/`)

- **CA:** RSA-3072 self-signed root created on first boot (or `npm run ca:init`);
  private key encrypted at rest under a passphrase stored with 0600-style
  permissions in the app-data directory; never exported via any API.
- **Leaf certificates:** validity 365 days; subject
  `CN=<username>, E=<email>, OU=<signing|encryption>, O=Framewright`;
  signed by the CA's SHA-256 RSA-PKCS#1-v1.5 signature (X.509 standard).
- **Two certificates per identity:** `digitalSignature` key usage for the EC
  signing key, `keyEncipherment` for the RSA encryption key.
- **Validation** (single server-side choke point + browser re-check):

| Check | Meaning |
| --- | --- |
| Signature / chain | Issuer signature verifies up to a trust anchor |
| Validity window | `notBefore`/`notAfter` vs current time |
| Revocation | Serial on the local revocation list → reject |
| Purpose | signing vs encryption must match the operation |
| Owner binding | certificate must belong to the acting user |
| Trust source | `local-ca` (this system), `explicit-trust` (user-added), `self-signed` / `untrusted` (distinguished and displayed, never silently trusted) |

The CA is a **local demonstration trust anchor**; its certificates are not in
any public trust store.
