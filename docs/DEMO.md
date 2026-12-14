# Recording the Video Demo

This document is a shot-by-shot script for producing the project's video
demo. It walks through every major feature using only real operations —
nothing is staged or faked, and every result shown on screen comes from the
live application.

## Before you record

```powershell
npm install
npm run setup        # db:migrate + ca:init
npm run demo:seed    # optional but recommended: alice/bob/carol identities
npm run dev
```

Open **http://localhost:5173** in a clean Chrome/Edge window (1280×720 or
larger). Recommended: a second browser profile (or InPrivate window) for the
second identity in the Secure Channel segment.

**Total recording time:** ~8–10 minutes of screen time.

---

## Segment 1 — Dashboard & the editor still works (0:00–0:45)

1. The app opens on the **Dashboard** — point at the recent-projects list
   (real IndexedDB data, storage usage) and the Secure Studio status rail.
2. Click a project (or **New project**) → the timeline editor: import a
   short clip, drag it onto the timeline, play the preview, add a text
   overlay, undo/redo.
3. Narration point: *everything in the original editor is unchanged; project
   data still lives in IndexedDB.*

## Segment 2 — Secure Studio shell & registration (0:45–1:15)

1. Click **Secure Studio** in the top bar (shield icon).
2. Show the sign-in gate → switch to **Create an account** → register
   `alice` (or your own name).
3. Narration point: *accounts are local only; the password is scrypt-hashed
   server-side; the session is an HttpOnly cookie.*

## Segment 3 — Keys & certificates (1:15–2:15)

1. **Key Management** → generate a *signing* key with a backup password →
   show the key row (fingerprint, vault: present, backup: stored) and the
   downloaded `.fwkeybackup.json`.
2. Generate an *encryption* key the same way.
3. **Certificate Manager** → show the local CA panel (subject, fingerprint,
   disclaimer text) → issue a certificate for each key → expand one
   certificate to show validation checks (chain, validity, revocation, trust).
4. Narration point: *private keys are non-extractable in this browser; the
   server only ever received public keys; the CA is a local demonstration
   trust anchor — not trusted by browsers or operating systems, by design.*

## Segment 4 — Sign & Verify (2:15–3:30)

1. **Sign Video** → choose a video file → **Sign video** → show the
   server-side verification checks (hash recomputed, ECDSA verified,
   certificate valid…).
2. Download the `.fwsig`.
3. **Verify Video** → select the original file + package → **Verify** →
   show *Both verifications passed* with both panels.
4. Open the file in a hex editor (or append one byte with any tool), re-run
   verification → show the red verdict: *Rejected locally — the file does not
   match the signed hash*.
5. Narration point: *verification hashes the file you actually provide —
   the package's own claim is never trusted. A valid signature proves file
   integrity and signer identity; it does not prove the video depicts a real
   event.*

## Segment 5 — Encrypt & Decrypt (3:30–4:45)

1. (If needed) register a second account in a second browser profile,
   generate its keys + certificates there.
2. **Encrypt Video** (as alice) → select the second identity as recipient →
   encrypt → show *sender authenticated*, package id, download `.fwenc`.
3. In the second profile: **Decrypt Video** → show the received package →
   **Decrypt** → show the eight checks (recipient key binding, RSA-OAEP
   unwrap, sender signature, GCM authentication, plaintext hash…) and the
   saved file.
4. Attempt decryption with the *wrong* identity (import the `.fwenc` into
   alice's list) → show the refusal: *no key in this browser's vault matches
   the package's recipient key*.
5. Narration point: *fresh AES key per package, wrapped to the recipient's
   RSA-OAEP key, signed by the sender. This scheme is confidential but not
   forward-secret — that's what the Secure Channel is for.*

## Segment 6 — Secure Channel handshake (4:45–6:15)

1. Profile A: **Secure Channel** → propose a session with profile B.
2. Profile B (refresh): **Verify proposal & accept** → show the transcript
   signature verification.
3. Profile A: **Verify acceptance & activate** → channel becomes active.
4. Exchange 2–3 messages both ways → show decrypted bubbles.
5. (Optional, strong finish) Copy a message ciphertext, re-post it via the
   API → show the replay rejection; or reload profile A's tab → show the
   honest notice that the session key is gone (forward secrecy trade-off).
6. Narration point: *ephemeral ECDH keys are destroyed after the handshake;
   the server only ever saw signatures, public keys and ciphertext.*

## Segment 7 — Security Lab (6:15–7:15)

1. **Security Lab** → **Run all simulations** → let the progress run
   (~5 seconds) → show the green summary: *13/13 protections held*.
2. Expand 2–3 simulations (video tampering, revoked certificate, MITM key
   substitution) and scroll through their step-by-step evidence.
3. Narration point: *these are real attacks run against the live code with
   throwaway identities — if a protection ever failed it would be shown as
   FAILED, not hidden.*

## Segment 8 — Activity, dashboard & wrap-up (7:15–8:00)

1. **Security Activity** → show the audit rows generated by everything you
   just did (login, key.register, certificate.issue, video.sign,
   video.verify, video.encrypt, video.decrypt, lab.run).
2. Click **Dashboard** (top-left of the Studio header) → the global
   dashboard → point at the live counters and the recent-activity feed in
   the Secure Studio rail.
3. **Secure Sharing** → show the signed/encrypted file lists and the
   offline-transfer explanation.
4. Click **Editor** (top-left, next to Dashboard) → back to the unchanged
   video editor.
5. Closing narration: *fully local, no cloud services, no paid APIs; the
   repository contains the README, tests, CI and full documentation of what
   this system does — and does not — prove.*

---

## Recording tips

- Use `Win + Alt + R` (Xbox Game Bar), OBS, or any screen recorder; record
  the browser window only.
- Narrate live or add a voice-over later — the on-screen text already
  explains each step.
- Keep the DevTools console closed for the main take; reopen it only if you
  want to show the absence of console errors (a nice credibility beat for
  Segment 7).
- If anything fails during recording, re-run it — the operations are
  idempotent (keys and certificates can always be regenerated; the lab cleans
  up its `__lab_*` identities automatically).
