# Contributing to Framewright Secure Studio

Thanks for helping improve the project. This document covers how to set up a
development environment, what the testing obligations are, and the security
rules that every contribution must follow.

## Development setup (Windows / PowerShell)

Prerequisites: **Node.js 26+** (the backend uses the built-in `node:sqlite`
module — no native build tools, no Docker) and npm 11+.

```powershell
npm install          # installs root deps, then server deps (postinstall)
npm run setup        # = install + db:migrate + ca:init (creates %LOCALAPPDATA%\Framewright)
npm run dev          # starts API (127.0.0.1:4321) + Vite UI (localhost:5173)
```

The SQLite database, local-CA secrets and stored videos live in
`%LOCALAPPDATA%\Framewright` — never in a temp directory.

## Before you open a pull request

```powershell
npm run typecheck    # root (tsc -b) + server (tsc --noEmit) must both be clean
npm run build        # production build must succeed
npm run test:security# 30 automated tests (shared crypto, API, attack lab)
```

All three must pass. CI runs the same commands on Ubuntu and Windows.

## Security rules (non-negotiable)

1. **No plaintext passwords** — server-side verification only via the stored
   `scrypt$N$r$p$salt$hash` format; never log or return password material.
2. **No private keys in the database or API** — private keys are generated in
   the browser and stored as non-extractable `CryptoKey` objects in the
   `framewright-security` IndexedDB database. The server stores public keys,
   fingerprints and (optionally) password-encrypted PKCS#8 backups only.
3. **No hardcoded secrets** — session secrets and the CA passphrase come from
   `.env` / generated files under the app-data directory.
4. **Parameterized SQL only** — every query goes through placeholders; write
   multi-statement changes inside a transaction.
5. **Separate signing and encryption keys** — ECDSA P-256 for signatures,
   RSA-OAEP-3072 for key wrapping; never reuse one key for both.
6. **The editor's IndexedDB (`framewright-db`) is off limits** — security code
   must use the separate `framewright-security` database and must never delete
   or modify editor project records.
7. **Honest claims** — never write documentation or UI copy that claims a
   signature proves a video depicts a real event, or that RSA-OAEP video
   encryption provides forward secrecy.

## Code style

- TypeScript strict-ish: the frontend uses `verbatimModuleSyntax` — use
  `import type` for type-only imports.
- Shared cryptographic code lives in `shared/` and must stay byte-for-byte
  compatible between browser and Node (both sides canonicalize JSON with the
  same `canonicalize()` implementation — do not replace it with `JSON.stringify`).
- React pages under `src/components/studio/pages/` take no props; they read
  auth from `useAuth()` and navigate with `useAppView().setPage()`.
- UI components come from `src/components/studio/ui.tsx` so the Studio keeps
  the Framewright visual design.
- Comment the *why* for any cryptographic step (what an attacker would gain if
  it were removed).

## Adding a feature

See the "Extension guide" section of the README for the three extension points:
a new Studio page, a new API route, and a new shared crypto operation.

## Reporting security issues

Please do not open a public issue for vulnerabilities in the cryptography.
Describe the issue privately to the maintainers, including the exact
`npm run test:security` output and (if possible) a failing test case.
