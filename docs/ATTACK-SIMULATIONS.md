# Attack Simulations

The Security Lab (`Security Lab` page → *Run all simulations*, or
`POST /api/lab/run`) executes real attacks against the live application code.
Each simulation creates **throwaway identities** (`__lab_*` usernames, cleaned
up afterwards), performs the attacker's action through the same services the
UI uses, and records step-by-step whether the protection held.

Nothing is pre-recorded or mocked: keys are freshly generated, certificates are
really issued, files are really modified. If a protection ever fails, the lab
reports **FAILED** and shows the failing step — the UI does not hide it.

## Scope and honesty

- Results are evidence about **this code, on this machine, at this moment**.
  They are not a general proof of security and do not cover side channels,
  physical access, malware, or a compromised operating system.
- Simulations 1–8 are the eight attacks required by the project brief;
  9–13 extend them (MITM, forward secrecy, channel replay, authorization,
  trust anchors).
- The same suite runs in CI (`server/tests/lab.test.ts`) so regressions are
  caught automatically.

---

## The thirteen simulations

### 1. Video tampering detection — *Integrity*
**Attacker:** obtains a signed video, flips one byte, keeps the original
`.fwsig`.
**Defence exercised:** verification re-hashes the *received* file and compares
it with the signed hash.
**Expected:** verification fails with a content-modified reason; the signature
is not accepted.

### 2. Wrong public key rejection — *Identity*
**Attacker:** rewrites the signer/certificate fields in a signature package to
point at a different key they control, then re-signs with that key.
**Defence exercised:** the certificate fingerprint bound into the payload must
match the certificate actually used; the server independently re-verifies with
its own certificate records.
**Expected:** the certificate-fingerprint binding and/or ECDSA verification
fails.

### 3. Ciphertext tampering detection — *Confidentiality*
**Attacker:** flips bits in a `.fwenc` chunk and in the manifest.
**Defence exercised:** AES-256-GCM per-chunk tags plus manifest-bound AAD.
**Expected:** authenticated decryption fails with a tag-mismatch error; the
plaintext is never returned.

### 4. Unauthorized decryption refusal — *Confidentiality*
**Attacker:** takes a package addressed to victim B and attempts decryption
with their own key A.
**Defence exercised:** recipient-key binding — the manifest's recipient key
fingerprint must match a vault key before any unwrap is attempted.
**Expected:** refused before any key material is used.

### 5. Expired certificate rejection — *PKI*
**Attacker:** presents a real, correctly-signed certificate whose validity
window has passed (lab issues one with an already-past `notAfter`).
**Defence exercised:** validity-window check in the single validation path.
**Expected:** validation reports *expired*; the certificate is not valid for
signing or encryption.

### 6. Revoked certificate rejection — *PKI*
**Attacker:** revokes a certificate (simulating key compromise) and then tries
to use it.
**Defence exercised:** the revocation registry is consulted on every validation.
**Expected:** the certificate is rejected with the revocation reason.

### 7. Signature package substitution — *Integrity*
**Attacker:** swaps a victim's `.fwsig` for one over a *different* file
(both produced legitimately by the system).
**Defence exercised:** the video hash inside the package no longer matches the
file it is presented with.
**Expected:** verification fails — the signed payload and the actual file
disagree.

### 8. Replay / package-ID reuse — *Replay*
**Attacker:** re-delivers a previously accepted package whose `packageId` is
already in the registry but whose content now differs.
**Defence exercised:** the replay registry stores the first payload hash per
`packageId`.
**Expected:** id reuse with *different* content is rejected; identical
re-delivery is allowed but recorded (duplicate delivery is not an attack).

### 9. MITM public-key substitution — *MITM*
**Attacker:** in the encryption flow, substitutes their own RSA public key for
the recipient's (the classic key-substitution MITM).
**Defence exercised:** recipients are only ever fetched from validated
certificates, and on upload the server compares the wrapped key fingerprint
with the claimed recipient certificate.
**Expected:** the package is refused — the wrapped key does not belong to the
claimed recipient certificate.
**Honest note:** this is an *application-level* MITM defence. It assumes the
API channel itself is not tampered with — on localhost that is the realistic
threat model; on a network deployment you would front this with TLS and
certificate pinning.

### 10. Forward secrecy of the secure channel — *Forward secrecy*
**Attacker:** obtains a participant's **long-term** private key (the worst
case short of live memory access) and tries to derive past session keys and
read recorded channel traffic.
**Defence exercised:** sessions use fresh ephemeral ECDH keys that are
discarded after the handshake; the long-term key only signs transcripts.
**Expected:** no session key can be derived from long-term keys; past messages
stay unreadable. The simulation also asserts that we make **no** forward-secrecy
claim for RSA-OAEP video encryption (that scheme is documented as
non-forward-secret).

### 11. Secure-channel message replay — *Replay*
**Attacker:** captures a valid channel message and re-sends it, and separately
tries to skip a sequence number.
**Defence exercised:** unique message IDs and strictly increasing sequence
numbers enforced server-side; AAD binds message id/sender/sequence into the
GCM tag.
**Expected:** both the duplicate and the gap are rejected.

### 12. Multi-user authorization enforcement — *Authorization*
**Attacker:** authenticated as user A, tries to read, download, delete and
verify user B's keys, certificates, signed videos, encrypted packages and
channels.
**Defence exercised:** per-route ownership checks (`user_id` must match the
session) — tested against every owning resource type.
**Expected:** every cross-user operation returns 403/404; the owner's identical
operation succeeds. (At least three distinct identities are involved:
`__lab_*` users plus, in manual testing, alice/bob/carol.)

### 13. Trust-anchor distinction — *PKI*
**Attacker:** presents three certificates: self-signed, issued by the local
CA, and imported from an external source.
**Defence exercised:** validation reports the trust source explicitly instead
of treating "parses" as "trusted".
**Expected:** only local-CA (or explicitly trusted) certificates validate as
trusted; self-signed and unknown-external certificates are rejected or shown
as untrusted.

---

## Running them

```powershell
npm run dev            # in one terminal
# then either:
#   - open http://localhost:5173 → Secure Studio → Security Lab → Run all
#   - or: curl -X POST http://127.0.0.1:4321/api/lab/run --cookie "fw_session=…"
npm run test:security  # the same simulations as part of the automated suite
```

Latest local run (2026-12-14, Windows 11, Node v26.5.1):
**13/13 protections held · 5,283 ms** — reproduced by `npm run test:security`
(30/30 tests) and by CI on Ubuntu and Windows.
