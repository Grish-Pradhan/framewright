# Framewright Secure Studio — Technical Report

**A locally-hosted PKI-based video security platform built on the Framewright browser video editor**

*Word count: ~2,500*

---

## 1. Introduction

Video evidence is only as trustworthy as the chain that carries it from capture
to publication. A single altered byte, a substituted signing key, or a replayed
package can silently destroy that trust, and most editing tools offer no
cryptographic means of detecting any of it. This project addresses that gap by
extending **Framewright**, an open-source browser-based timeline video editor
(Grish-Pradhan, 2025), into **Framewright Secure Studio**: a fully functional,
locally-hosted security platform that adds digital signatures, hybrid
encryption, a local public-key infrastructure (PKI), authenticated key backup
and restore, a forward-secret secure channel, multi-user authentication and
authorization, an audit trail, and an attack-simulation laboratory — without
removing any existing editor capability.

The design constraints were deliberate and severe: no Docker, no cloud
databases or storage (Supabase, Firebase), no paid application programming
interfaces (APIs), and no external services for core functionality. The system
must run offline on a Windows machine after dependency installation, must never
store plaintext passwords or private keys in the database, and must preserve
all pre-existing editor features and their IndexedDB project data. Every
security claim made by the interface must be true, and every claim the system
*refuses* to make — that a signature proves a video depicts a real event, that
RSA-OAEP encryption provides forward secrecy — is stated explicitly in the
user interface, the documentation and this report.

The contribution is threefold: (1) a working end-to-end security layer
integrated into a real, non-trivial application rather than a toy; (2) a
cryptographic design in which the *same* code runs in the browser and on the
server, eliminating a whole class of canonicalisation mismatches; and (3) an
executable security evaluation — a laboratory that performs real attacks
against the live system and reports honestly whether each protection held.

---

## 2. Background

### 2.1 Digital signatures and PKI

A digital signature binds an identity to a message. The sender hashes the
message and signs the digest with their private key; anyone holding the
corresponding public key can verify it. Because hash functions are collision
resistant, verification over the hash is equivalent to verification over the
full message — essential for multi-gigabyte videos. This project uses
**ECDSA with P-256 and SHA-256**, which offers 128-bit security with compact
64-byte raw signatures.

Public keys are only useful if they belong to the claimed identity; that is the
role of a **PKI**. X.509 certificates bind a public key to a subject name by
having a certificate authority (CA) sign the binding. Verification then
requires chain-building to a trust anchor, a validity window check, and a
revocation check. This system implements all three against a **local
demonstration CA**, and carefully distinguishes *self-signed*,
*locally-CA-issued* and *externally imported* certificates — a distinction the
interface displays rather than hides.

### 2.2 Hybrid encryption

Public-key encryption is slow and size-limited, so practical systems encrypt
data with a symmetric key and wrap that key asymmetrically — **hybrid
encryption**. Here, each package receives a fresh AES-256 content key,
authenticated per-chunk with AES-GCM, wrapped with the recipient's
**RSA-OAEP (SHA-256, 3072-bit)** public key. OAEP's random padding and
hash-then-encode structure give semantic security under standard assumptions.

### 2.3 Forward secrecy

Hybrid encryption as above is confidential but **not forward-secret**: if the
recipient's private key is later compromised, every recorded package becomes
readable. Forward secrecy requires symmetric keys derived from *ephemeral*
Diffie–Hellman exchanges that are discarded after use, so long-term key
compromise cannot retroactively decrypt traffic. The project therefore
implements forward secrecy only for the **secure channel** (ephemeral ECDH →
HKDF-SHA-256 → AES-256-GCM) and explicitly declines to claim it for stored
video packages.

### 2.4 Password hashing and sessions

Passwords are hashed with **scrypt** (N=32768, r=8, p=1), a memory-hard KDF
resisting GPU attack, storing parameters, salt and hash in a single string.
Sessions use opaque random tokens whose SHA-256 hashes alone are persisted, so
a database leak yields no usable session; the token travels only in an
`HttpOnly`, `SameSite=Strict` cookie.

---

## 3. System Design

### 3.1 Architecture

The system is a three-part monorepo: a React + TypeScript + Vite frontend
(the original editor plus eleven Security Studio pages), an Express +
TypeScript backend with its own package, and a **`shared/` directory of
cryptographic code imported by both runtimes**. This last decision is the
architectural keystone: signature canonicalisation, package formats and
handshake transcripts are defined once, so a signature produced in the browser
verifies byte-identically on the server. Storage is SQLite via Node's
built-in `node:sqlite` module — no native compilation, no database server —
held in the platform application-data directory (`%LOCALAPPDATA%\Framewright`),
never in temporary storage. All SQL is parameterised; multi-statement writes
occur inside transactions.

### 3.2 Key management

Key pairs are generated by Web Crypto **in the browser** and stored as
non-extractable `CryptoKey` objects in a dedicated IndexedDB database
(`framewright-security`) — separate from the editor's `framewright-db`, which
the security layer never touches. Non-extractable means JavaScript can *use*
the key but cannot *read* it; there is no API path that accepts a private key
from the network. Two distinct key pairs per identity serve two distinct
purposes: ECDSA P-256 for signing and RSA-OAEP-3072 for encryption — key
separation by construction.

Because non-extractable keys cannot be exported, portability is provided by
password-protected backups: the PKCS#8 bytes are encrypted with AES-256-GCM
under a PBKDF2-SHA-256 (600,000 iterations) derived key, with the canonical
backup header as additional authenticated data (AAD). Any header tampering
fails decryption; a wrong password fails closed; on restore the key is
re-imported as non-extractable and the transient bytes are zeroed.

### 3.3 Signatures and verification

A signature package (`.fwsig`, format `FramewrightSignaturePackage v1`) binds:
format and version, a random package identifier, the file's name, size and
SHA-256, the signer's user identity and certificate fingerprint/serial/PEM,
the signing timestamp, an application context, and a random nonce — all inside
the canonical payload covered by the ECDSA signature. Verification
**re-computes the hash from the actual file provided**; the package's own hash
claim is never trusted. It then verifies the signature, parses the
certificate, checks its fingerprint binding, validity window, chain to a trust
anchor, revocation status and purpose, and finally consults the replay
registry: a package identifier previously seen with *different* content is
rejected, while identical re-delivery is recorded as a duplicate rather than
an attack. The server performs this entire sequence on upload before storing
anything; the browser repeats it independently on download, and the interface
displays both verdicts — including disagreement — separately.

### 3.4 Hybrid encryption package

Encrypted packages (`.fwenc`, magic `FWENC001`) contain a header, a canonical
JSON manifest, and length-prefixed ciphertext chunks. The manifest records the
package identifier, algorithm identifiers, plaintext hash, sender and
recipient certificate bindings, an 8-byte random IV prefix, chunk size and
timestamp, and carries the sender's ECDSA signature over the manifest itself.
Encryption generates a fresh AES-256 content key and IV prefix per package;
each 4 MiB chunk uses nonce = prefix ‖ counter (unique per chunk) with AAD
binding the manifest digest, chunk index and final-chunk flag. After
decryption the plaintext is re-hashed against the manifest — the manifest is
authenticated, then independently confirmed.

### 3.5 Secure channel

The forward-secret channel (`FramewrightSecureChannel/1`) runs a
three-message handshake: the initiator sends an ephemeral P-256 public key and
nonce with the transcript signed by their long-term key; the recipient
verifies that signature against the initiator's certificate, contributes their
own ephemeral key and nonce, and signs the extended transcript; the initiator
verifies it and both sides derive the session key as
HKDF-SHA-256(ECDH(ephemeral, ephemeral), salt = full handshake transcript,
info = protocol label) → AES-256-GCM. Messages carry canonical AAD binding
protocol, session, message identifier, sender and a strictly increasing
sequence number. Ephemeral private keys exist only in tab memory and are
discarded after the handshake — later compromise of a long-term key cannot
decrypt recorded sessions. The relay server stores only signatures, ephemeral
public keys and ciphertext.

### 3.6 Authentication, authorisation and audit

Registration and login are backed by scrypt password verification and opaque
sessions as described in §2.4. Every non-public route sits behind an
authentication middleware, and every resource additionally enforces ownership
(`user_id` must match the session). Request bodies are validated with zod.
Security-relevant events — login, key registration, certificate issuance and
revocation, signing, verification, encryption, decryption, channel transitions,
laboratory runs — append rows to an audit table that the interface renders
read-only.

---

## 4. Implementation

The frontend reuses the existing zustand state architecture: a small
`useAppView` store switches between `editor` and `studio` views without
introducing a router, so the editor's data flow remains untouched. Studio pages
take no props; they read the session from an auth store and navigate via the
view store, keeping them trivially testable. All Studio UI components derive
from a shared primitive module so the visual language of the original editor
is preserved.

The backend is deliberately small: route modules for auth, keys, certificates,
signed videos, encrypted videos, recipients, channels, dashboard, audit and
the laboratory; service modules containing the business logic and all SQL; a
certificate module implementing issuance, validation and revocation; and a
demonstration-seed script creating three identities (alice, bob, carol) for
multi-user scenarios. Secrets — session pepper, CA passphrase — are read from
`.env` or generated on first run into the app-data directory; nothing
hard-coded is committed.

Two implementation defects were found and fixed during integration testing and
illustrate why the testing phase matters: the demonstration-seed script
imported sibling modules with paths correct only for its *intended* location
rather than its actual one, and two command-line entry points loaded the X.509
library before the `reflect-metadata` polyfill it requires. Both were caught
by actually running the scripts, not by reasoning about them.

---

## 5. Security Evaluation

The system was evaluated against the ST6051CEM requirements as follows.

**(A) Man-in-the-middle prevention.** Key material is only ever obtained from
certificates that pass the single server-side validation path, and the client
re-checks the chain locally before using any key. Every encrypted package's
wrapped-key fingerprint is compared against the claimed recipient certificate
on upload, so a substituted key cannot survive. Secure-channel transcripts are
signed by long-term keys bound to certificates, preventing ephemeral-key
injection. A practical simulation (laboratory attack 9) substitutes an
attacker's RSA key mid-flow and observes the rejection. Scope is stated
honestly: these are application-layer defences on a loopback API; a network
deployment must add TLS.

**(B) Replay prevention.** Unique random package identifiers are registered
with their first payload hash; reuse with different content is rejected.
Signed timestamps and context are inside every signature. Channel sessions are
one-time state machines (initiate → accept → finalize, each firing exactly
once), and messages require fresh identifiers and `sequence = last + 1`.

**(C) Forward secrecy.** Provided by authenticated ephemeral ECDH with
HKDF-SHA-256 and AES-256-GCM for the secure channel only; laboratory attack 10
demonstrates that long-term key compromise yields no past session keys, and
asserts that no forward-secrecy claim is made for RSA-OAEP video packages.

**(D) Identities.** At least three user identities exercise authentication and
authorisation: laboratory throwaway identities plus seeded alice/bob/carol and
locally registered accounts. Laboratory attack 12 attempts every cross-user
read, write and delete and requires 403/404 on all of them while the owner's
identical operations succeed.

**(E) Use cases.** Three real-world workflows — journalism (source-to-publication
chain of custody), digital forensics (seizure-to-review integrity with
audit trail), and corporate recording (confidentiality, revocation on
departure, and the deliberate *absence* of admin escrow) — are documented in
`docs/USE-CASES.md`, each with explicit statements of what the system does and
does not establish.

**(F) Open source.** MIT licence with attribution to the upstream Framewright
project; README covering architecture, algorithms, Windows installation and an
extension guide; comments explaining cryptographic *why*; CONTRIBUTING.md;
automated unit and integration tests; GitHub Actions CI running typecheck,
build and the full test suite on Ubuntu and Windows.

**(G) Deliverables.** Repository, install/build instructions, example
workflows, automated test results, a scripted video demo and this report —
with no fabricated results anywhere: every number quoted is reproducible with
the commands given.

---

## 6. Testing and Results

The automated suite contains 30 tests across three files. *Shared-core* (9
tests) covers canonicalisation determinism, signature round-trips and tamper
cases, hybrid encryption round-trips, backup encrypt/restore and the channel
handshake. *API* (17 tests) covers registration, login, logout, session
invalidation, authorisation boundaries, key lifecycle, certificate issue /
expire / revoke / validate, signed- and encrypted-video flows, recipients,
dashboard and audit. *Lab* (4 tests) executes the attack simulations
end-to-end.

The laboratory performs **thirteen** real attacks: video tampering, wrong
public key, ciphertext tampering, unauthorised decryption, expired
certificate, revoked certificate, package substitution, replay/identifier
reuse, MITM key substitution, forward secrecy, channel replay, multi-user
authorisation and trust-anchor distinction. On the development machine
(Windows 11, Node v26.5.1) the suite passed **30/30** and the in-browser
laboratory reported **13/13 protections held in 5,283 ms**. A manual browser
smoke test additionally exercised registration, key generation with backup,
certificate issuance, signing a 1.4 MiB file, verifying both the genuine pair
and a single-bit-tampered copy, encrypting to a second identity, and
decrypting with a non-extractable vault key — all eight decryption checks
passing with zero console errors.

These results are evidence about this code on this machine at this moment.
They are not a proof of security; no formal external audit has been performed.

---

## 7. Limitations

The local CA is a demonstration trust anchor: its certificates are valid only
inside this application and are rejected by browsers and operating systems —
by design for an offline product. A signature proves file integrity and
signer identity, never that footage depicts a real event or that it was
unmanipulated *before* signing. Stored packages are not forward-secret;
session keys are volatile by design and vanish on page reload; certificate
trust rests on the local CA with no out-of-band key verification. The system
does not defend against endpoint compromise, malware, screen capture or
coerced users, and the server necessarily learns metadata (who signed what,
when). The audit log lives in the same database it describes and would need
external notarisation for legal-grade custody. Finally, laboratory results,
however consistent, are not a substitute for professional review.

---

## 8. Conclusion

Framewright Secure Studio demonstrates that a real browser video editor can be
extended into a complete, offline, PKI-based security platform without
sacrificing its original capabilities or depending on a single cloud service.
By concentrating all cryptography in one shared module, keeping private keys
non-extractable in the browser, forcing every verification to re-derive its
facts from actual bytes, and publishing an executable laboratory of attacks
that must pass before claims are made, the project achieves a security posture
that is both strong where it can be and honest about where it cannot. The
resulting system is suitable for demonstration, teaching and small-team
offline workflows — and its documentation is explicit about everything it
refuses to promise.

---

## References

- Grish-Pradhan (2025). *Framewright: a browser-based timeline video editor.*
  https://github.com/Grish-Pradhan/framewright
- National Institute of Standards and Technology (2019). *FIPS 186-4: Digital
  Signature Standard (DSA).* — ECDSA parameters.
- National Institute of Standards and Technology (2020). *FIPS 202: SHA-3
  Standard (including SHA-256).* 
- Krawczyk, H. et al. (2010). *RFC 5869: HMAC-based Extract-and-derive Key
  Expansion (HKDF).*
- Bellare, M. & Rogaway, P. (1994). *Optimal asymmetric encryption — OAEP.*
  Advances in CRYPTO '94.
- Percival, C. & Josephson, S. (2012). *RFC 7914: scrypt password-based key
  derivation.*
- Cooper, D. et al. (2008). *RFC 5280: Internet X.509 PKI Certificate and CRL
  Profile.*
- Rescorla, E. (2018). *RFC 8446: Transport Layer Security (TLS) 1.3.*
  (cited for the network-deployment scope boundary)
