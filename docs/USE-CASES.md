# Real-World Use Cases

Three concrete workflows showing how Framewright Secure Studio is used in
practice. Each maps directly onto features that exist in the product today,
and each ends with an honest note about what the system can and cannot
establish.

---

## Use case 1 — Journalism: publishing verified footage from a source

**Scenario.** A reporter receives raw field footage from a confidential source,
edits it in Framewright, and publishes it together with cryptographic proof
that the published file is byte-identical to what the source delivered and has
not been altered in the newsroom.

**Workflow.**

1. **Source side (offline).** The source opens the Security Studio, creates a
   signing identity (ECDSA key generated in their browser, CA-issued signing
   certificate), and drags the raw file into **Sign Video**. The page hashes
   the file locally, signs it, and produces `field-report.mp4` +
   `field-report.mp4.fwsig`.
2. **Transport.** Both files travel over any channel the parties already trust
   (USB hand-off, Secure Channel message, mail). An interceptor sees an
   ordinary video and a JSON file of no evidentiary value without the rest.
3. **Newsroom.** The editor imports the pair into **Verify Video**. The page
   re-hashes the *received* file, verifies the ECDSA signature, checks the
   signer's certificate against the local CA, its expiry/revocation status,
   and the replay registry — then shows both the browser-side and
   server-side verdicts side by side.
4. **Edit + re-sign.** If the newsroom cuts the footage, the editor exports
   from the timeline and ticks **Sign & Secure this export** in the export
   dialog — the new file gets its own package signed by the *newsroom's* key,
   creating an unbroken chain of custody: source signature → edit → newsroom
   signature.
5. **Publication.** Video + `.fwsig` are published together; any reader can
   re-run verification independently and see exactly which key signed which
   bytes, and when.

**What this establishes:** the published file is exactly the file the source
handed over (integrity), and it was signed by a key bound to a specific
identity in this PKI (authenticity of the *file*).
**What it does not establish:** that the footage depicts a real event, when it
was shot, or that it was not manipulated *before* signing — stated explicitly
in the UI. For a public-facing deployment the local CA would need to be replaced
by a CA the audience already trusts; this system ships a local demonstration CA
and says so.

---

## Use case 2 — Digital forensics: chain-of-custody for exhibit files

**Scenario.** A digital forensics examiner processes a video exhibit, produces
a working copy for review, and needs to demonstrate that neither exhibit nor
derived copy was altered after seizure.

**Workflow.**

1. **Intake.** The examiner registers an account on the forensic workstation
   (scrypt-hashed password, session cookie), generates signing + encryption
   keys in the browser vault, and has the local CA issue certificates.
2. **Seizure hashing & signing.** The exhibit file is imported and signed in
   **Sign Video**: SHA-256, ECDSA signature, `.fwsig` package with a random
   `packageId`, timestamp, filename, size, examiner identity and certificate
   fingerprint — all inside the signed payload. The record is stored in the
   local database and appears in the **Security Activity** audit log
   (`video.sign`, `video.verify` events with resource IDs).
3. **Verification at any later point.** Re-opening **Verify Video** with the
   exhibit and its package re-computes the hash from the actual file. Any
   post-seizure modification — even a single flipped bit — fails the hash
   comparison and is reported as a content-modified reason.
4. **Replay & substitution resistance.** The replay registry means a
   re-delivered `packageId` with *different* content is rejected, and swapping
   in a different (even legitimately signed) file fails the hash binding —
   both are exercised in the Security Lab.
5. **Confidential transfer.** Copies sent to counsel are encrypted with
   **Encrypt Video** to the counsel's RSA key; only their vault can open the
   package, and the recipient-key binding ensures it cannot be silently
   re-addressed to an attacker's key.

**What this establishes:** byte-level integrity of each exhibit since signing,
attribution to the examiner's key, a tamper-evident timestamped audit trail,
and confidentiality of transferred copies.
**What it does not establish:** that the original capture was genuine, that
the workstation itself was not compromised, or anything a court would accept
without proper accreditation — the audit log lives in the same SQLite file it
describes and would need external notarisation (e.g. a hash-transparency
ledger) for legal-grade custody.

---

## Use case 3 — Corporate surveillance context: protecting — and constraining — internal footage

**Scenario.** A company records internal safety incidents and HR interviews.
Two opposite needs arise: the footage must not leak (confidentiality), and the
records team must be able to prove recordings were not silently edited or
selectively deleted (integrity + accountability).

**Workflow.**

1. **Separation of duties via identities.** The recording team, the compliance
   officer and the HR department each hold their own accounts with their own
   keys — multi-user authorization means the compliance officer can verify but
   not decrypt interview footage, and the recorder cannot revoke certificates
   they do not own. (The lab's *multi-user authorization* simulation
   demonstrates every cross-user operation being refused with 403.)
2. **Controlled distribution.** Interview footage is encrypted to the HR
   department's RSA certificate only. Anyone who intercepts the file —
   including an internal attacker on the file share — sees ciphertext.
3. **Tamper-evidence for compliance.** Signed incident recordings cannot be
   silently altered: compliance re-verifies stored files against their
   packages on a schedule; the Security Activity log records who verified what
   and when.
4. **Revocation on staff departure.** When a recorder leaves, the compliance
   officer revokes their signing certificate (Certificate Manager → Revoke).
   From that moment their signatures no longer validate — future forgeries
   with their old key are rejected — while past signatures remain verifiable
   against the historical record.
5. **Honest constraint on surveillance itself.** The system deliberately gives
   no hidden access: administrators cannot decrypt files addressed to others
   (the CA has no escrow key), and the audit log records certificate and key
   events. This is a *limitation* for a company hoping for blanket monitoring —
   and a deliberate design property for the people being recorded.

**What this establishes:** confidentiality of footage against everyone but the
intended recipients, tamper-evidence of stored recordings, and an attributable
audit trail of security events.
**What it does not establish:** protection against an employee photographing
their screen, prevention of pre-signing edits by the recording team, or any
claim about workplace-monitoring law — organisations must still handle consent
and retention policy themselves; this tool only makes the *files* tamper-evident
and confidential.

---

## Summary table

| | Journalism | Digital forensics | Corporate |
| --- | --- | --- | --- |
| Integrity | Source → newsroom chain of custody | Seizure-to-review chain | Compliance re-verification |
| Authenticity | Reporter/source keys + CA certificates | Examiner key + audit log | Per-department identities |
| Confidentiality | Embargoed packages | Encrypted transfer to counsel | HR-only decryption |
| Replay/ substitution | Public re-verification | Registry + hash binding | Scheduled re-verification |
| Key lifecycle | Per-story keys | Per-case keys | Revocation on departure |
| Honest gap | Local CA not public; no pre-signing proof | Audit log not externally notarised | No screen-level or pre-signing control |
