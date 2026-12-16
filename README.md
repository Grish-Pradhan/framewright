# Framewright Secure Studio

**A locally-hosted, PKI-based video security platform built on top of the
[Framewright](https://github.com/Grish-Pradhan/framewright) browser video
editor.**

Framewright Secure Studio keeps everything that makes Framewright useful — the
timeline editor, preview, media library, IndexedDB project storage and the
real-time export pipeline — and adds a complete **Security Studio**: digital
signatures, hybrid encryption, a local certificate authority, password-protected
key backups, a forward-secret secure channel, an audit trail and an attack
simulation lab.

Everything runs **on your own machine**. No Docker, no Supabase/Firebase, no
cloud database or storage, no paid APIs. After `npm install`, the core product
works fully offline on Windows (developed and tested on Windows 11, Node v26).

> **Attribution.** The editor half of this project — UI, timeline, rendering,
> export — is derived from **Framewright by Grish-Pradhan**
> (<https://github.com/Grish-Pradhan/framewright>), used with attribution as
> the foundation of this extension. The original work remains © its author;
> see [LICENSE](LICENSE).

---

## Contents

- [What you get](#what-you-get)
- [Architecture](#architecture)
- [Algorithms (summary)](#algorithms-summary)
- [Windows install & quick start](#windows-install--quick-start)
- [Scripts](#scripts)
- [Deploy for global sharing](#deploy-for-global-sharing)
- [Testing](#testing)
- [Security honesty notes](#security-honesty-notes)
- [Extension guide](#extension-guide)
- [Documentation index](#documentation-index)
- [License](#license)

---

## What you get

### The editor (unchanged from Framewright)

Multi-track timeline (drag/trim/split/snap/zoom), canvas preview player,
media library with thumbnails and waveforms, text/captions/stickers/filters/
effects/keyframes with undo/redo, project management in IndexedDB, and export
to WebM/MP4 — all client-side.

The app opens on a global **Dashboard**: recent projects read live from
IndexedDB with one-click open/new, storage usage, and a Secure Studio status
rail (session, key/certificate counters, recent audit events — or a sign-in
prompt when signed out).

### Security Studio (new)

| Area | What it does |
| --- | --- |
| **Secure Vault** | At-a-glance overview of keys, certificates, signed and received videos |
| **Key Management** | Generate ECDSA P-256 + RSA-OAEP-3072 pairs in the browser; non-extractable vault storage; PBKDF2+AES-256-GCM encrypted backups; import/restore |
| **Certificate Manager** | Local CA: issue, validate, expire, revoke, trust anchors, external import; self-signed vs local-CA vs external clearly distinguished |
| **Sign Video** | SHA-256 + ECDSA P-256 + `.fwsig` package; server re-hashes and re-verifies before storing |
| **Verify Video** | Independent double verification (browser + server PKI/replay checks) against the *actual* file you provide |
| **Encrypt Video** | Hybrid encryption: fresh AES-256-GCM key per package, RSA-OAEP-3072 wrap, sender-signed manifest |
| **Decrypt Video** | Authenticated decryption with the browser-held private key; refuses wrong-key packages; re-hashes plaintext |
| **Secure Sharing** | File-based exchange of videos + `.fwsig` / `.fwenc` packages, per-user permissions, expiring share links, and copyable resource IDs |
| **Secure Channel** | Forward-secret messaging: ephemeral ECDH + HKDF-SHA-256 + AES-256-GCM, both handshake messages signed |
| **Teams** | Create teams, invite/request to join, owner/admin approval, role management (owner/admin/editor/viewer), team-shared resources, and team audit log |
| **Security Lab** | 13 attack simulations executed against the live code (tampering, wrong key, MITM, replay, revocation, authorization boundaries, etc.) |
| **Security Activity** | Server-written audit log of every security-relevant event |

Authentication is real: registration with scrypt password hashing, opaque
session tokens stored only as SHA-256 hashes, `HttpOnly` `SameSite=Strict`
cookies, and per-user authorization on every route.

---

## Architecture

```
framewright/
├── src/                          # React + Vite frontend (original editor + Studio)
│   ├── App.tsx                   # view switch: editor ⇄ Security Studio
│   ├── components/
│   │   ├── layout|media|audio|text|timeline|preview|properties|export/   # original editor
│   │   └── studio/
│   │       ├── SecurityStudio.tsx  # shell: nav + auth gate
│   │       ├── AuthGate.tsx        # sign-in / registration
│   │       ├── ui.tsx              # Studio design primitives
│   │       └── pages/              # 11 pages (dashboard … activity)
│   └── lib/security/             # frontend security infrastructure
│       ├── api.ts                # typed fetch wrapper (credentials, errors)
│       ├── authStore.ts          # zustand auth state
│       ├── appView.ts            # editor ⇄ studio view switch
│       ├── vault.ts              # IndexedDB "framewright-security" key vault
│       └── identity.ts           # joins certificates × vault × session
├── shared/                       # crypto used IDENTICALLY by browser and Node
│   ├── canonical.ts              # deterministic JSON canonicalization
│   ├── hashes.ts                 # SHA-256 (streamed over Blobs / files)
│   ├── signatures.ts             # .fwsig create/verify
│   ├── encryption.ts             # FWENC001 encrypt/decrypt
│   ├── session.ts                # secure-channel handshake + messages
│   ├── backup.ts                 # PBKDF2 + AES-GCM private-key backups
│   ├── certificates.ts           # X.509 parse/build helpers
│   └── types.ts, constants.ts
├── server/                       # Express + TypeScript backend (own package.json)
│   └── src/
│       ├── index.ts              # app bootstrap (creates local CA at boot)
│       ├── config.ts             # app-data paths (%LOCALAPPDATA%\Framewright)
│       ├── db.ts / migrate.ts    # node:sqlite, parameterized SQL, transactions
│       ├── auth.ts               # scrypt hashing, sessions
│       ├── routes/               # auth, keys, certificates, signed-videos,
│       │                         # encrypted-videos, recipients, channels,
│       │                         # dashboard, audit, lab, projects
│       ├── services/             # business logic incl. lab.ts (13 simulations)
│       ├── certificates/         # local CA (issue/validate/revoke)
│       └── demo/seed.ts          # alice / bob / carol demo identities
└── .github/workflows/ci.yml      # typecheck + build + tests on Ubuntu & Windows
```

Key design decisions:

- **One crypto implementation, two runtimes.** `shared/` is imported by both
  the browser and the server so signatures, canonicalization and package
  formats are byte-identical on both sides.
- **Private keys never leave the browser.** They are created as
  non-extractable `CryptoKey` objects in a *separate* IndexedDB database
  (`framewright-security`); the editor's `framewright-db` is never touched.
- **The server never trusts the client.** Uploads are re-hashed,
  re-verified and validated against PKI state server-side; the client then
  independently re-verifies what it downloads.
- **SQLite via Node's built-in `node:sqlite`** — no native modules to compile
  on Windows, no Docker.

---

## Algorithms (summary)

Full specifications: [docs/ALGORITHMS.md](docs/ALGORITHMS.md).

| Function | Algorithm |
| --- | --- |
| Password storage | `scrypt` N=32768, r=8, p=1 — stored as `scrypt$N$r$p$salt$hash` |
| Sessions | 256-bit opaque token; only its SHA-256 hash stored; `HttpOnly` `SameSite=Strict` cookie |
| Signatures | SHA-256 of file → ECDSA P-256 over a canonical payload binding hash, size, filename, signer identity, certificate fingerprint/serial, timestamp, nonce → `.fwsig` JSON package |
| Verification | Hash **re-computed from the actual file**; ECDSA verified; certificate parsed, chain-checked to the local CA, expiry/revocation/purpose checked; package IDs checked against a replay registry |
| Hybrid encryption | Fresh random AES-256 content key + nonce **per package**; file encrypted chunk-wise with AES-256-GCM (per-chunk nonce, manifest-bound AAD); content key wrapped with recipient RSA-OAEP-3072 (SHA-256); manifest signed by sender's ECDSA key; plaintext SHA-256 re-checked after decryption |
| Key backups | PKCS#8 → PBKDF2-SHA-256 (600,000 iterations) + AES-256-GCM, canonical header as AAD |
| Certificates | X.509 issued by a local RSA-3072 CA; two certs per identity: `digitalSignature` (EC) + `keyEncipherment` (RSA) |
| Secure channel | Authenticated ephemeral ECDH P-256 → HKDF-SHA-256 (handshake-bound salt) → AES-256-GCM; both handshake messages signed by long-term ECDSA keys; strictly-increasing message sequence numbers |

---

## LAN access (other computers on your network)

To let another computer on the same Wi-Fi/LAN open Framewright:

```powershell
npm run build
npm run server
```

The server binds to `0.0.0.0` by default and prints a LAN URL, for example:

```text
[framewright] LAN access: http://192.168.1.50:4321
```

Open that URL from the other computer's browser. Make sure Windows Firewall allows inbound connections to Node/port `4321` (or the port you set).

- Same-origin mode (recommended): build + `npm run server` serves the UI and API together on one port.
- Dev mode: `npm run dev` also binds Vite to `0.0.0.0` (use the printed Network URL).
- To restrict to this machine only: set `FRAMEWRIGHT_HOST=127.0.0.1`.

> **Note (Web Crypto):** plain HTTP works on `localhost`, but `crypto.subtle` is not available on non-localhost LAN IPs in browsers. For other devices, use HTTPS (Cloudflare Tunnel/Caddy/TLS) or test from `http://localhost` on the host machine.

## Windows install & quick start

**Prerequisites:** Node.js **26+** (`node -v`), npm 11+, Windows 10/11
(may work on macOS/Linux — CI runs both — but Windows is the tested target).
No Docker, no database server, no build tools needed.

```powershell
# 1. Get the code (clone or download), then:
cd framewright-main

# 2. Install everything (root deps + server deps via postinstall)
npm install

# 3. One-time setup: create the SQLite schema in %LOCALAPPDATA%\Framewright
#    and generate the local CA (secrets are created automatically, never committed)
npm run db:migrate
npm run ca:init

# 4. Optional: create three demo identities (alice, bob, carol) for
#    multi-user scenarios — password Framewright!Demo1
npm run demo:seed

# 5. Run API + UI together
npm run dev
```

Open **http://localhost:5173**, click **Secure Studio** in the top bar, and
register an account. Then:

1. **Key Management** → generate a *signing* and an *encryption* key
   (choose a backup password so the key can be restored later).
2. **Certificate Manager** → issue a certificate for each key.
3. **Sign Video** / **Encrypt Video** → real operations on files you pick.
4. **Security Lab** → run all 13 attack simulations.

Environment variables are optional — see
[`server/.env.example`](server/.env.example). If `.env` is missing, secrets
are generated on first run into the app-data directory.

---

## Scripts

| Command | What it does |
| --- | --- |
| `npm install` | Installs frontend + backend dependencies |
| `npm run setup` | `install` + `db:migrate` + `ca:init` |
| `npm run dev` | API (`0.0.0.0:4321`) + Vite UI (`localhost:5173`) together |
| `npm run server` | Build + run API only |
| `npm run dev:ui` | Frontend only (expects the API on 4321) |
| `npm run db:migrate` | Creates/updates the SQLite schema |
| `npm run ca:init` | Creates the local certificate authority |
| `npm run demo:seed` | Creates alice/bob/carol demo identities |
| `npm run typecheck` | `tsc -b` (frontend) + `tsc --noEmit` (server) |
| `npm run build` | Production build to `dist/` |
| `npm run test` / `test:security` | Full security test suite |
| `npm run lint` | oxlint |

### Deploy for global sharing

To make one Framewright instance reachable to other users (one deployed server):

```bash
npm run build
# set env (or use server/.env / systemd env)
FRAMEWRIGHT_HOST=0.0.0.0
FRAMEWRIGHT_PORT=4321
FRAMEWRIGHT_PUBLIC_ORIGIN=https://your-domain.example
FRAMEWRIGHT_ALLOWED_ORIGINS=https://your-domain.example
FRAMEWRIGHT_TRUST_PROXY=true
FRAMEWRIGHT_SECURE_COOKIES=true
npm --prefix server run start
```

The server serves the built frontend (`dist/`) and the API from the same origin.
Put it behind HTTPS (Caddy/Nginx/Cloudflare Tunnel/reverse proxy). For a Raspberry Pi/home server, Cloudflare Tunnel is a simple way to get a fixed HTTPS domain.

Users register on that instance, issue/import certificates, and share encrypted `.fwenc` packages or signed `.fwsig` records through the normal Secure Studio flows.

**Security note:** this makes the app network-accessible. Use HTTPS, strong passwords, a trusted host, and keep the local CA/data directory private. Private keys still remain non-extractable in each user's browser; the server stores accounts, public certs, audit records, and encrypted package files.

### Sharing & teams (how it works)

- **Verify (not secret):** share the original video + `.fwsig`. Anyone with the files can verify; no private key needed.
- **Encrypted (confidential):** sender encrypts for the recipient’s **encryption certificate** and shares the `.fwenc`. Only the intended recipient’s private key (in their browser vault) can decrypt.
- **Teams:** users can create teams, invite by username, or request to join by Team ID (owner/admin approves). Owners can manage roles/permissions. Team-shared resources can be downloaded from the platform.
- **Share links:** owners can create expiring download links for signed/encrypted packages.
- **Important:** removing a member revokes future app access, but cannot recall files already downloaded/decrypted.

## Testing

```powershell
npm run test:security
```

| Suite | Tests | Covers |
| --- | --- | --- |
| `shared-core` | 9 | Canonicalization, signature round-trip + tamper cases, hybrid encryption round-trip, backup encrypt/restore, channel handshake |
| `api` | 17 | Auth (register/login/logout/session/authorization), keys, certificates (issue/expire/revoke/validate), signed & encrypted video flows, recipients, dashboard, audit |
| `lab` | 4 | Attack simulations executed end-to-end — see below |

The **Security Lab** (`npm run demo:seed` not required; runs on demand from
the Studio UI or `POST /api/lab/run`) performs **13 real attacks** against
throwaway identities and reports whether each protection held:

1. Video tampering detection · 2. Wrong public key rejection ·
3. Ciphertext tampering detection · 4. Unauthorized decryption refusal ·
5. Expired certificate rejection · 6. Revoked certificate rejection ·
7. Signature package substitution · 8. Replay / package-ID reuse ·
9. MITM public-key substitution · 10. Forward secrecy of the secure channel ·
11. Secure-channel message replay · 12. Multi-user authorization enforcement ·
13. Trust-anchor distinction (self-signed vs local-CA vs external)

Details and honest scope limits: [docs/ATTACK-SIMULATIONS.md](docs/ATTACK-SIMULATIONS.md).

CI (GitHub Actions) runs typecheck, production build and the whole suite on
**Ubuntu and Windows** for every push/PR: [.github/workflows/ci.yml](.github/workflows/ci.yml).

---

## Security honesty notes

These are stated in the UI, the docs and here — consistently:

- **The local CA is a demonstration trust anchor.** Certificates issued by it
  are cryptographically valid *within this system* but are **not** trusted by
  browsers, operating systems or the public Web PKI. That is by design for an
  offline local product.
- **A valid signature proves file integrity and signer identity — nothing
  about the world.** It does not prove a video depicts a real event, when it
  was shot, or that the camera clock was correct.
- **RSA-OAEP video encryption does NOT provide forward secrecy.** A compromised
  recipient private key decrypts every package ever addressed to it. Forward
  secrecy is provided only by the **Secure Channel** (ephemeral ECDH), and the
  UI says so on both pages.
- **Session keys live in tab memory only.** Reloading the page destroys them —
  that is the forward-secrecy trade-off, not a bug.
- **Lab results are evidence about this code, on this machine, at this
  moment** — not a general proof of security.
- No claim is made that this system prevents malware, an attacker with local
  admin access, or coerced key entry.

Full threat model: [docs/SECURITY.md](docs/SECURITY.md).

---

## Extension guide

### Add a Security Studio page

1. Create `src/components/studio/pages/MyPage.tsx` with
   `export default function MyPage()` — **no props**. Read the session with
   `useAuth((s) => s.user)`, navigate with `useAppView((s) => s.setPage)`,
   and build the UI from `../ui` primitives.
2. Add `"mypage"` to the `StudioPage` union in
   `src/lib/security/appView.ts`.
3. Register it in `PAGES` and `NAV` in
   `src/components/studio/SecurityStudio.tsx`.

### Add an API route

1. Create `server/src/routes/myFeature.ts` with an Express router, mounted
   behind `requireAuth`, validating input with `zod`.
2. Put logic in `server/src/services/…` using parameterized SQL only
   (`db.ts` helpers), wrapped in `db.transaction(…)`.
3. Record security-relevant events with the audit helper.
4. Mount the router in `server/src/index.ts`.
5. Add a typed client function in `src/lib/security/api.ts` and tests in
   `server/tests/api.test.ts`.

### Add a shared cryptographic operation

1. Implement it in `shared/` using `canonicalize()` for any signed/encrypted
   metadata, Web Crypto (`crypto.subtle`) for primitives, and
   `@noble/hashes` for incremental hashing. It must run unchanged in both
   the browser and Node.
2. Add round-trip **and** tamper tests to `server/tests/shared-core.test.ts`.
3. If it introduces a new package format, version it explicitly
   (like `FramewrightSignaturePackage v1` / `FWENC001`) and reject unknown
   versions.

---

## Documentation index

| Document | Contents |
| --- | --- |
| [docs/ALGORITHMS.md](docs/ALGORITHMS.md) | Full protocol & format specifications |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model, protections, honest limitations |
| [docs/ATTACK-SIMULATIONS.md](docs/ATTACK-SIMULATIONS.md) | The 13 lab attacks, expected outcomes, scope |
| [docs/USE-CASES.md](docs/USE-CASES.md) | Journalism, digital forensics, corporate surveillance workflows |
| [docs/REPORT.md](docs/REPORT.md) | 2,500-word academic report on design & security evaluation |
| [docs/DEMO.md](docs/DEMO.md) | Scripted walkthrough for recording the video demo |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Dev setup, security rules, PR checklist |

---

## License

MIT — see [LICENSE](LICENSE). The original Framewright editor remains
© [Grish-Pradhan](https://github.com/Grish-Pradhan/framewright), used here
with attribution.
