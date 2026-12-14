# Security Model & Honest Limitations

This document states what Framewright Secure Studio defends against, how, and —
just as importantly — **what it does not defend against**. The same statements
appear in the UI wherever they matter.

---

## 1. What this system is

A **local, offline-first video security platform**: a video editor plus a
Security Studio that provides file integrity (signatures), confidentiality
(hybrid encryption), identity (a local PKI), forward-secret messaging (secure
channel), protected key backup/restore, authentication/authorization and an
audit trail — all on one machine, with no cloud components.

## 2. Assets we protect

| Asset | Threat if lost |
| --- | --- |
| Private keys (signing/encryption) | Forged signatures, decryption of all past packages |
| Passwords | Account takeover, audit-log impersonation |
| Video integrity | Silent modification of published evidence |
| Video confidentiality | Exposure of embargoed/sensitive footage |
| Session tokens | Impersonation of a logged-in user |
| Audit trail | Undetectable tampering with the record of events |

## 3. Threat model (in scope)

1. **Network/off-path observer** who obtains files or API responses
   (e.g. a copied `.fwenc`/`.fwsig`, a stolen database dump).
2. **Malicious or compromised transport** between client and API that tries to
   substitute keys or replay packages (application-level defences; see §6).
3. **Another authenticated user** of the same installation (horizontal
   privilege escalation).
4. **Tampering in transit or at rest** with videos, packages or manifests.
5. **Replay attackers** reusing packages, session material or channel messages.
6. **A curious server operator reading the database** — sessions are hashed,
   passwords are scrypt-hashed, private keys are absent (except
   password-encrypted backups).
7. **Lost/stolen backup file** — offline brute-force resistance comes from
   PBKDF2-600k + AES-GCM with authenticated header.

## 4. Defences by layer

### 4.1 Application / authentication
- scrypt (N=32768, r=8, p=1) password hashing, constant-time comparison.
- Opaque session tokens; only SHA-256 hashes stored; `HttpOnly`,
  `SameSite=Strict` cookie.
- `requireAuth` middleware on every non-public route; resource-level
  ownership checks on every read/write of keys, certificates, videos,
  channels and audit entries.
- Input validation with zod on every route; parameterized SQL exclusively;
  multi-statement writes in transactions.

### 4.2 Cryptography (see [ALGORITHMS.md](ALGORITHMS.md))
- Signatures: SHA-256 + ECDSA P-256, raw IEEE-P1363 encoding, canonical JSON.
- Encryption: fresh AES-256 key + nonce per package, AES-256-GCM per chunk with
  manifest-bound AAD, RSA-OAEP-3072 (SHA-256) key wrap, sender-signed manifest,
  plaintext re-hash after decryption.
- Backups: PBKDF2-SHA-256 (600k) + AES-256-GCM, canonical header as AAD.
- Secure channel: ephemeral ECDH P-256 → HKDF-SHA-256 → AES-256-GCM with both
  handshake legs signed; strictly sequenced messages.
- Key separation: distinct signing/encryption keys; distinct ephemeral/session
  material; non-extractable vault keys.

### 4.3 Key storage
- Browser: non-extractable `CryptoKey` objects in a dedicated IndexedDB
  database (`framewright-security`) scoped to the user id. They can perform
  operations but cannot be read out by JavaScript.
- Server: public keys/fingerprints only, plus optional password-encrypted
  PKCS#8 backups. CA private key encrypted at rest in the app-data directory,
  never exposed through any route.
- Secrets (session pepper, CA passphrase) come from `.env` or are generated on
  first run — never committed.

### 4.4 Verification is never client-trust-only
- Uploads are re-hashed and re-verified server-side against PKI state.
- Downloads are re-verified in the browser against the actual bytes.
- Two independent results are displayed; disagreement is surfaced, not hidden.

## 5. Explicit non-goals / honest limitations

These are stated in the UI, README and report:

1. **The local CA is not globally trusted.** Its certificates are valid only
   inside this application on this machine. No browser or OS will accept them,
   by design.
2. **A signature does not certify reality.** It proves: this file, unchanged,
   was in possession of this key at approximately this time. It does **not**
   prove the video depicts a real event, when it was filmed, or that the
   footage is unmanipulated *before* signing.
3. **RSA-OAEP video encryption is not forward-secret.** Compromise of a
   recipient's private key decrypts every package ever sent to them. Forward
   secrecy exists only in the Secure Channel.
4. **Session keys are volatile.** They live in tab memory; reloading loses
   them (the cost of forward secrecy). There is no out-of-band key
   verification — identity trust rests entirely on the local CA.
5. **No protection against endpoint compromise.** Malware, a compromised OS,
   screen recording, or a coerced user can exfiltrate plaintext and keys.
6. **No protection against pre-signing manipulation.** Footage can be edited
   *before* the honest user signs it; the system cannot detect that.
7. **Timing metadata is visible to the server.** The server sees who signed,
   what (filenames/sizes), when — it cannot read encrypted content, but it is
   not blind.
8. **Lab results are local evidence**, not a certified audit. No formal
   third-party review has been performed.

## 6. MITM reasoning (ST6051CEM §A)

- Key material only ever comes from certificates validated by the single
  server-side validation path, and the client re-checks the chain locally
  before using a key.
- The wrapped-key fingerprint in every `.fwenc` package is checked against the
  claimed recipient certificate on upload — a substituted key cannot survive.
- Secure-channel transcripts are signed by long-term keys bound to
  certificates, so an active relay cannot inject its own ephemeral keys without
  failing a signature check.
- **Scope:** these are application-layer defences assuming a local API
  (`127.0.0.1`). On a real network deployment you must add TLS with proper
  certificate management in front of the API; that is out of scope for an
  offline local product and is not claimed.

## 7. Replay reasoning (ST6051CEM §B)

- Every signature/encryption package carries a random unique `packageId`;
  the registry rejects reuse with different content.
- Signed timestamps and context fields are covered by signatures.
- Secure-channel sessions are one-time (initiate → accept → finalize exactly
  once); messages require fresh IDs and `sequence = last + 1`.
- Session tokens are single opaque values stored hashed — a database dump does
  not yield usable sessions.

## 8. Reporting problems

Please report suspected vulnerabilities privately to the maintainers rather
than in a public issue, with a reproduction case (ideally a failing test in
`server/tests/`).
