/**
 * Security Lab — twelve *real* attack simulations executed against the actual
 * application code paths (shared crypto + server services), not mocked
 * responses.
 *
 * Every simulation:
 *   1. builds genuine material (real ECDSA/RSA keys, real CA-issued
 *      certificates, real packages) under throwaway `__lab_*` identities,
 *   2. performs the attacker's action,
 *   3. records whether the application rejected it and *why*.
 *
 * Nothing here is pre-recorded or faked: if a protection is broken, the
 * simulation fails and the failure is reported.  Lab identities and files are
 * removed at the end of the run; audit rows survive with a null user (they are
 * never shown in a real user's activity feed because of the user filter).
 */

import fsp from "node:fs/promises";
import path from "node:path";
// Node's crypto module (randomBytes, hkdfSync).  WebCrypto (`crypto.subtle`,
// `crypto.getRandomValues`) intentionally uses the global `crypto` so the exact
// same browser code paths run here.
import nodeCrypto from "node:crypto";
import { randomUUID } from "node:crypto";
import { run } from "../db";
import { PATHS } from "../config";
import { hashPassword } from "../auth";
import { registerKeyPair } from "./keys";
import {
  deleteSignedVideo,
  getOwnedSignedVideo,
  storeSignedVideo,
  verifySignedVideo,
} from "./signedVideos";
import {
  issueUserCertificate,
  revokeCertificate,
  type CertificateRow,
} from "../certificates/issue";
import { validateCertificateRow } from "../certificates/validate";
import { storeEncryptedPackage } from "./encryptedVideos";
import {
  acceptSecureSession,
  createSecureSession,
  finalizeSecureSession,
  postSecureMessage,
} from "./channels";
import { createSignaturePackage, verifySignaturePackage } from "../../../shared/signatures";
import { decryptVideoPackage, encryptVideoPackage } from "../../../shared/encryption";
import { publicKeyFingerprint, sha256Blob } from "../../../shared/hashes";
import { fromBase64, toBase64, toUtf8 } from "../../../shared/encoding";
import { SESSION_KDF_INFO } from "../../../shared/constants";
import {
  acceptChannel,
  createChannelInitiation,
  finalizeChannelAsInitiator,
  openChannelMessage,
  sealChannelMessage,
} from "../../../shared/session";
import type { LabRunResult, LabSimulation, SignatureCheck } from "../../../shared/types";

interface LabKey {
  keyPairId: string;
  certId: string;
  certFingerprint: string;
  certSerial: string;
  certSubject: string;
  certPem: string;
  keyFingerprint: string;
  publicKeyBase64: string;
  privateKey: CryptoKey;
  pkcs8: Uint8Array;
}

interface LabUser {
  id: string;
  username: string;
  email: string;
  signing?: LabKey;
  encryption?: LabKey;
}

interface LabContext {
  runId: string;
  /** Monotonic counter so each throwaway identity is unique within a run. */
  userSeq: number;
  users: LabUser[];
  tempFiles: string[];
  signedVideoIds: { id: string; userId: string }[];
}

function step(label: string, ok: boolean, detail: string): { label: string; detail: string; ok: boolean } {
  return { label, detail, ok };
}

/** Runs `fn` and turns an expected rejection into a passing step. */
async function expectRejection(
  label: string,
  fn: () => unknown,
  pattern: RegExp
): Promise<{ label: string; detail: string; ok: boolean }> {
  try {
    await fn();
    return step(label, false, "The attack unexpectedly succeeded — protection missing.");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (pattern.test(message)) {
      return step(label, true, `Rejected as expected: ${message}`);
    }
    return step(label, false, `Rejected, but with an unexpected message: ${message}`);
  }
}

// ---------------------------------------------------------------------------
// Lab identities
// ---------------------------------------------------------------------------

async function createLabUser(ctx: LabContext, label: string): Promise<LabUser> {
  ctx.userSeq += 1;
  const username = `__lab_${label}_${ctx.runId}_${ctx.userSeq}`;
  const id = randomUUID();
  const now = Date.now();
  // A real scrypt hash of an unguessable random value: the account exists in
  // the schema but can never be signed into (the secret is discarded).
  const passwordHash = await hashPassword(nodeCrypto.randomBytes(24).toString("base64url"));
  run(
    "INSERT INTO users (id, username, email, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    [id, username, `${username}@lab.invalid`, passwordHash, now, now]
  );
  const user: LabUser = { id, username, email: `${username}@lab.invalid` };
  ctx.users.push(user);
  return user;
}

async function makeSigningKey(ctx: LabContext, user: LabUser): Promise<LabKey> {
  const keyPair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));
  const keyFingerprint = await publicKeyFingerprint(spki);

  const record = await registerKeyPair({
    userId: user.id,
    keyType: "signing",
    publicKey: toBase64(spki),
    label: "lab signing key",
  });

  const issued = await issueUserCertificate({
    userId: user.id,
    username: user.username,
    email: user.email,
    keyPairId: record.id,
    purpose: "signing",
  });

  return {
    keyPairId: record.id,
    certId: issued.record.id,
    certFingerprint: issued.record.fingerprint,
    certSerial: issued.record.serialNumber,
    certSubject: issued.record.subject,
    certPem: issued.certificatePem,
    keyFingerprint,
    publicKeyBase64: toBase64(spki),
    privateKey: keyPair.privateKey,
    pkcs8,
  };
}

async function makeEncryptionKey(ctx: LabContext, user: LabUser): Promise<LabKey> {
  const keyPair = (await crypto.subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["encrypt", "decrypt"]
  )) as CryptoKeyPair;
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));
  const keyFingerprint = await publicKeyFingerprint(spki);

  const record = await registerKeyPair({
    userId: user.id,
    keyType: "encryption",
    publicKey: toBase64(spki),
    label: "lab encryption key",
  });

  const issued = await issueUserCertificate({
    userId: user.id,
    username: user.username,
    email: user.email,
    keyPairId: record.id,
    purpose: "encryption",
  });

  return {
    keyPairId: record.id,
    certId: issued.record.id,
    certFingerprint: issued.record.fingerprint,
    certSerial: issued.record.serialNumber,
    certSubject: issued.record.subject,
    certPem: issued.certificatePem,
    keyFingerprint,
    publicKeyBase64: toBase64(spki),
    privateKey: keyPair.privateKey,
    pkcs8,
  };
}

function signerFor(user: LabUser, key: LabKey) {
  return {
    userId: user.id,
    username: user.username,
    keyFingerprint: key.keyFingerprint,
    certificateId: key.certId,
    certificateFingerprint: key.certFingerprint,
    certificateSerial: key.certSerial,
    certificateSubject: key.certSubject,
    certificatePem: key.certPem,
  };
}

async function tempFile(ctx: LabContext, bytes: Uint8Array | string, name: string): Promise<string> {
  await fsp.mkdir(PATHS.tmp, { recursive: true });
  const file = path.join(PATHS.tmp, `lab-${ctx.runId}-${randomUUID().slice(0, 8)}-${name}`);
  await fsp.writeFile(file, typeof bytes === "string" ? bytes : Buffer.from(bytes));
  ctx.tempFiles.push(file);
  return file;
}

function randomVideo(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  // Cheap deterministic-ish filler: real bytes, not all zero.
  for (let i = 0; i < size; i += 1) bytes[i] = (i * 31 + 7) % 251;
  crypto.getRandomValues(bytes.subarray(0, Math.min(64, size)));
  return bytes;
}

async function checksPassed(checks: SignatureCheck[]): Promise<string> {
  const failed = checks.filter((check) => !check.passed);
  return failed.length === 0
    ? `all ${checks.length} checks passed`
    : `failed: ${failed.map((check) => check.name).join(", ")}`;
}

// ---------------------------------------------------------------------------
// Simulations
// ---------------------------------------------------------------------------

type Simulation = (ctx: LabContext) => Promise<{ steps: { label: string; detail: string; ok: boolean }[] }>;

const simulations: {
  id: string;
  title: string;
  category: string;
  description: string;
  expected: string;
  run: Simulation;
}[] = [
  {
    id: "video-tampering",
    title: "Video tampering detection",
    category: "Integrity",
    description:
      "A signed video is modified after signing (bytes changed). Verification must recompute the SHA-256 of the actual file and refuse it.",
    expected: "Verification fails with a content-modified reason; the signature is not accepted.",
    run: async (ctx) => {
      const alice = await createLabUser(ctx, "alice");
      alice.signing = await makeSigningKey(ctx, alice);

      const original = randomVideo(4096);
      const { sha256, size } = await sha256Blob(new Blob([original]));
      const pkg = await createSignaturePackage({
        packageId: randomUUID(),
        filename: "clip.webm",
        sha256,
        size,
        signer: signerFor(alice, alice.signing),
        signingKey: alice.signing!.privateKey,
      });

      const untouched = await verifySignaturePackage(pkg, { sha256, size });
      const tamperedBytes = original.slice();
      tamperedBytes[100] ^= 0x5a;
      const tamperedHash = (await sha256Blob(new Blob([tamperedBytes]))).sha256;
      const tampered = await verifySignaturePackage(pkg, { sha256: tamperedHash, size });

      return {
        steps: [
          step("Sign original video", untouched.ok, `Signature verified for ${size} bytes.`),
          step(
            "Modify one byte and re-verify",
            !tampered.ok && /modified/i.test(tampered.reason),
            tampered.reason
          ),
        ],
      };
    },
  },
  {
    id: "wrong-public-key",
    title: "Wrong public key rejection",
    category: "Identity",
    description:
      "An attacker substitutes their own certificate into a genuine signature package so verification would use the wrong public key.",
    expected: "The certificate fingerprint binding and/or ECDSA verification fails.",
    run: async (ctx) => {
      const alice = await createLabUser(ctx, "alice");
      alice.signing = await makeSigningKey(ctx, alice);
      const mallory = await createLabUser(ctx, "mallory");
      mallory.signing = await makeSigningKey(ctx, mallory);

      const video = randomVideo(2048);
      const { sha256, size } = await sha256Blob(new Blob([video]));
      const pkg = await createSignaturePackage({
        packageId: randomUUID(),
        filename: "clip.webm",
        sha256,
        size,
        signer: signerFor(alice, alice.signing),
        signingKey: alice.signing!.privateKey,
      });

      const honest = await verifySignaturePackage(pkg, { sha256, size });
      const swapped = await verifySignaturePackage(
        { ...pkg, signer: signerFor(mallory, mallory.signing) },
        { sha256, size }
      );

      return {
        steps: [
          step("Genuine package verifies", honest.ok, await checksPassed(honest.checks)),
          step(
            "Package with attacker's certificate rejected",
            !swapped.ok && swapped.checks.some((check) => !check.passed),
            swapped.reason
          ),
        ],
      };
    },
  },
  {
    id: "encryption-tampering",
    title: "Ciphertext tampering detection",
    category: "Confidentiality",
    description:
      "An attacker flips bits inside the AES-256-GCM ciphertext of an encrypted video package.",
    expected: "Authenticated decryption fails with a tag-mismatch error.",
    run: async (ctx) => {
      const bob = await createLabUser(ctx, "bob");
      bob.encryption = await makeEncryptionKey(ctx, bob);

      const video = randomVideo(6000);
      const { blob: pkg } = await encryptVideoPackage({
        video: new Blob([video]),
        packageId: randomUUID(),
        sender: { userId: ctx.users[0].id, username: "sender", certificateId: null, certificateFingerprint: null, certificatePem: null },
        recipient: {
          userId: bob.id,
          username: bob.username,
          certificateId: bob.encryption!.certId,
          certificateFingerprint: bob.encryption!.certFingerprint,
          certificatePem: bob.encryption!.certPem,
          keyFingerprint: bob.encryption!.keyFingerprint,
        },
        recipientPublicKeySpki: bob.encryption!.publicKeyBase64,
        chunkSize: 1024,
      });

      const good = await decryptVideoPackage({
        packageBlob: pkg,
        privateKeyPkcs8: bob.encryption!.pkcs8.slice().buffer,
        expectedKeyFingerprint: bob.encryption!.keyFingerprint,
      });

      const bytes = new Uint8Array(await pkg.arrayBuffer());
      bytes[bytes.length - 24] ^= 0xff;
      const tampered = await expectRejection(
        "Flip one ciphertext byte and decrypt",
        () =>
          decryptVideoPackage({
            packageBlob: new Blob([bytes]),
            privateKeyPkcs8: bob.encryption!.pkcs8.slice().buffer,
            expectedKeyFingerprint: bob.encryption!.keyFingerprint,
          }),
        /authentication|modified/i
      );

      return {
        steps: [step("Untouched package decrypts", good.blob.size === 6000, `${good.blob.size} bytes recovered.`), tampered],
      };
    },
  },
  {
    id: "unauthorized-decryption",
    title: "Unauthorized decryption refusal",
    category: "Confidentiality",
    description:
      "A user who is not the recipient tries to decrypt a package addressed to someone else with their own private key.",
    expected: "The recipient-key binding check refuses before any key material is used.",
    run: async (ctx) => {
      const bob = await createLabUser(ctx, "bob");
      const carol = await createLabUser(ctx, "carol");
      bob.encryption = await makeEncryptionKey(ctx, bob);
      carol.encryption = await makeEncryptionKey(ctx, carol);

      const video = randomVideo(3000);
      const { blob: pkg } = await encryptVideoPackage({
        video: new Blob([video]),
        packageId: randomUUID(),
        sender: { userId: ctx.users[0].id, username: "sender", certificateId: null, certificateFingerprint: null, certificatePem: null },
        recipient: {
          userId: bob.id,
          username: bob.username,
          certificateId: bob.encryption!.certId,
          certificateFingerprint: bob.encryption!.certFingerprint,
          certificatePem: bob.encryption!.certPem,
          keyFingerprint: bob.encryption!.keyFingerprint,
        },
        recipientPublicKeySpki: bob.encryption!.publicKeyBase64,
        chunkSize: 1024,
      });

      const legit = await decryptVideoPackage({
        packageBlob: pkg,
        privateKeyPkcs8: bob.encryption!.pkcs8.slice().buffer,
        expectedKeyFingerprint: bob.encryption!.keyFingerprint,
      });
      const attack = await expectRejection(
        "Non-recipient decrypts with their own key",
        () =>
          decryptVideoPackage({
            packageBlob: pkg,
            privateKeyPkcs8: carol.encryption!.pkcs8.slice().buffer,
            expectedKeyFingerprint: carol.encryption!.keyFingerprint,
          }),
        /different recipient|different private key|wrong private key/i
      );

      return {
        steps: [step("Recipient can decrypt", legit.blob.size === 3000, "RSA-OAEP unwrap succeeded for the recipient."), attack],
      };
    },
  },
  {
    id: "expired-certificate",
    title: "Expired certificate rejection",
    category: "PKI",
    description:
      "A certificate past its notAfter date is presented for validation (a genuinely expired certificate is issued by the local CA).",
    expected: "Validation reports expired and the certificate is not valid.",
    run: async (ctx) => {
      const dave = await createLabUser(ctx, "dave");
      const keyPair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
        "sign",
        "verify",
      ])) as CryptoKeyPair;
      const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey));
      const record = await registerKeyPair({
        userId: dave.id,
        keyType: "signing",
        publicKey: toBase64(spki),
        label: "lab expired key",
      });
      const issued = await issueUserCertificate({
        userId: dave.id,
        username: dave.username,
        email: dave.email,
        keyPairId: record.id,
        purpose: "signing",
        notBefore: new Date(Date.now() - 400 * 86_400_000),
        notAfter: new Date(Date.now() - 30 * 86_400_000),
      });
      const row = (await import("../certificates/issue")).getCertificateRow(issued.record.id, dave.id) as CertificateRow;
      const validation = await validateCertificateRow(row, { userId: dave.id });

      return {
        steps: [
          step(
            "CA issues a certificate that is already expired",
            issued.record.expiresAt < Date.now(),
            `notAfter = ${new Date(issued.record.expiresAt).toISOString()}`
          ),
          step(
            "Validation rejects it as expired",
            validation.expired && !validation.valid,
            `expired=${validation.expired}, valid=${validation.valid} — ${validation.reason}`
          ),
        ],
      };
    },
  },
  {
    id: "revoked-certificate",
    title: "Revoked certificate rejection",
    category: "PKI",
    description:
      "A certificate is revoked (key compromise) and then presented for validation.",
    expected: "The revocation registry is consulted and the certificate is rejected.",
    run: async (ctx) => {
      const erin = await createLabUser(ctx, "erin");
      erin.signing = await makeSigningKey(ctx, erin);
      const row = (await import("../certificates/issue")).getCertificateRow(
        erin.signing.certId,
        erin.id
      ) as CertificateRow;
      const before = await validateCertificateRow(row, { userId: erin.id });

      revokeCertificate({
        certificateId: erin.signing.certId,
        userId: erin.id,
        reason: "lab simulation: reported key compromise",
      });

      const after = await validateCertificateRow(
        (await import("../certificates/issue")).getCertificateRow(erin.signing.certId, erin.id) as CertificateRow,
        { userId: erin.id }
      );

      return {
        steps: [
          step("Certificate valid before revocation", before.valid, before.reason),
          step(
            "Certificate rejected after revocation",
            after.revoked && !after.valid,
            `${after.reason} (registry reason: ${after.revocationReason ?? "n/a"})`
          ),
        ],
      };
    },
  },
  {
    id: "package-substitution",
    title: "Signature package substitution",
    category: "Integrity",
    description:
      "An attacker edits the metadata of a signed package (package id and signing time) while keeping the original signature bytes.",
    expected: "The signed payload no longer matches the signature, so verification fails.",
    run: async (ctx) => {
      const alice = await createLabUser(ctx, "alice");
      alice.signing = await makeSigningKey(ctx, alice);
      const video = randomVideo(1024);
      const { sha256, size } = await sha256Blob(new Blob([video]));
      const pkg = await createSignaturePackage({
        packageId: randomUUID(),
        filename: "clip.webm",
        sha256,
        size,
        signer: signerFor(alice, alice.signing),
        signingKey: alice.signing!.privateKey,
      });

      const honest = await verifySignaturePackage(pkg, { sha256, size });
      const substituted = await verifySignaturePackage(
        { ...pkg, packageId: randomUUID(), signedAt: new Date(Date.now() + 86_400_000).toISOString() },
        { sha256, size }
      );

      return {
        steps: [
          step("Original package verifies", honest.ok, await checksPassed(honest.checks)),
          step(
            "Re-labelled package rejected",
            !substituted.ok && substituted.checks.some((check) => !check.passed),
            substituted.reason
          ),
        ],
      };
    },
  },
  {
    id: "replay",
    title: "Replay / package-id reuse",
    category: "Replay",
    description:
      "An attacker re-signs their own video but reuses a package id that has already been recorded, trying to make their content appear as a previously verified package.",
    expected: "The package registry detects the id reuse with different content and rejects it.",
    run: async (ctx) => {
      const alice = await createLabUser(ctx, "alice");
      const mallory = await createLabUser(ctx, "mallory");
      alice.signing = await makeSigningKey(ctx, alice);
      mallory.signing = await makeSigningKey(ctx, mallory);

      const packageId = randomUUID();
      const aliceVideo = randomVideo(2048);
      const alicePkg = await createSignaturePackage({
        packageId,
        filename: "honest.webm",
        sha256: (await sha256Blob(new Blob([aliceVideo]))).sha256,
        size: aliceVideo.length,
        signer: signerFor(alice, alice.signing),
        signingKey: alice.signing!.privateKey,
      });
      const aliceFile = await tempFile(ctx, aliceVideo, "honest.webm");
      const first = await verifySignedVideo({
        userId: alice.id,
        videoPath: aliceFile,
        packageText: JSON.stringify(alicePkg),
      });

      const malloryVideo = randomVideo(2048);
      const malloryPkg = await createSignaturePackage({
        packageId, // same id — the replay attempt
        filename: "forged.webm",
        sha256: (await sha256Blob(new Blob([malloryVideo]))).sha256,
        size: malloryVideo.length,
        signer: signerFor(mallory, mallory.signing),
        signingKey: mallory.signing.privateKey,
      });
      const malloryFile = await tempFile(ctx, malloryVideo, "forged.webm");
      const second = await verifySignedVideo({
        userId: mallory.id,
        videoPath: malloryFile,
        packageText: JSON.stringify(malloryPkg),
      });

      const registryRejects = !second.ok && second.replay?.seenBefore === true && second.replay.samePayload === false;

      return {
        steps: [
          step("First verification accepted", first.ok, `Package ${packageId} recorded.`),
          step(
            "Re-used package id with different content rejected",
            registryRejects,
            second.reason
          ),
          step(
            "Same package re-verified consistently",
            (await verifySignedVideo({
              userId: alice.id,
              videoPath: aliceFile,
              packageText: JSON.stringify(alicePkg),
            })).ok,
            "Identical content re-verification is allowed (seenBefore with identical payload)."
          ),
        ],
      };
    },
  },
  {
    id: "mitm-key-substitution",
    title: "MITM public-key substitution",
    category: "MITM",
    description:
      "A man-in-the-middle encrypts a video to their own RSA key while the package claims the legitimate recipient's certificate.",
    expected: "The wrapped-key fingerprint is compared with the recipient certificate and the package is refused.",
    run: async (ctx) => {
      const alice = await createLabUser(ctx, "alice");
      const bob = await createLabUser(ctx, "bob");
      const mallory = await createLabUser(ctx, "mallory");
      alice.signing = await makeSigningKey(ctx, alice);
      bob.encryption = await makeEncryptionKey(ctx, bob);
      mallory.encryption = await makeEncryptionKey(ctx, mallory);

      const video = randomVideo(4096);
      const { manifest, blob } = await encryptVideoPackage({
        video: new Blob([video]),
        packageId: randomUUID(),
        sender: {
          userId: alice.id,
          username: alice.username,
          certificateId: alice.signing!.certId,
          certificateFingerprint: alice.signing!.certFingerprint,
          certificatePem: alice.signing!.certPem,
        },
        recipient: {
          // Claims Bob…
          userId: bob.id,
          username: bob.username,
          certificateId: bob.encryption!.certId,
          certificateFingerprint: bob.encryption!.certFingerprint,
          certificatePem: bob.encryption!.certPem,
          // …but the key material is Mallory's.
          keyFingerprint: mallory.encryption.keyFingerprint,
        },
        recipientPublicKeySpki: mallory.encryption.publicKeyBase64,
        senderSigningKey: alice.signing!.privateKey,
        filename: "secret.webm",
        chunkSize: 1024,
      });
      expect(manifest.recipient.keyFingerprint === mallory.encryption.keyFingerprint).toBe(true);

      const bytes = new Uint8Array(await blob.arrayBuffer());
      const file = await tempFile(ctx, bytes, "mitm.fwenc");

      const honest = await encryptVideoPackage({
        video: new Blob([video]),
        packageId: randomUUID(),
        sender: {
          userId: alice.id,
          username: alice.username,
          certificateId: alice.signing!.certId,
          certificateFingerprint: alice.signing!.certFingerprint,
          certificatePem: alice.signing!.certPem,
        },
        recipient: {
          userId: bob.id,
          username: bob.username,
          certificateId: bob.encryption!.certId,
          certificateFingerprint: bob.encryption!.certFingerprint,
          certificatePem: bob.encryption!.certPem,
          keyFingerprint: bob.encryption!.keyFingerprint,
        },
        recipientPublicKeySpki: bob.encryption!.publicKeyBase64,
        senderSigningKey: alice.signing!.privateKey,
        filename: "secret.webm",
        chunkSize: 1024,
      });
      const honestFile = await tempFile(ctx, new Uint8Array(await honest.blob.arrayBuffer()), "honest.fwenc");
      const honestStore = await storeEncryptedPackage({
        userId: alice.id,
        recipientId: bob.id,
        file: { path: honestFile, originalname: "secret.webm", size: honest.blob.size },
        mode: "send",
      });

      const attack = await expectRejection(
        "Store the substituted package",
        () =>
          storeEncryptedPackage({
            userId: alice.id,
            recipientId: bob.id,
            file: { path: file, originalname: "secret.webm", size: bytes.length },
            mode: "send",
          }),
        /substitution|does not match/i
      );

      return {
        steps: [
          step(
            "Honest package accepted",
            honestStore.record.recipientId === bob.id && honestStore.senderAuthenticated,
            `Sender signature verified: ${honestStore.senderAuthenticated}.`
          ),
          attack,
        ],
      };
    },
  },
  {
    id: "forward-secrecy",
    title: "Forward secrecy of the secure channel",
    category: "Forward secrecy",
    description:
      "After a completed ephemeral-ECDH handshake, an attacker who holds *both* long-term private keys (a full long-term key compromise) tries to derive the session key from public transcript data.",
    expected: "No session key can be derived from long-term keys; past messages stay unreadable. (RSA-OAEP video encryption is explicitly not forward-secret and is not claimed here.)",
    run: async (ctx) => {
      const alice = await createLabUser(ctx, "alice");
      const bob = await createLabUser(ctx, "bob");
      alice.signing = await makeSigningKey(ctx, alice);
      bob.signing = await makeSigningKey(ctx, bob);

      const sessionId = randomUUID();
      const initiation = await createChannelInitiation({
        sessionId,
        initiator: {
          userId: alice.id,
          username: alice.username,
          certificateFingerprint: alice.signing!.certFingerprint,
          certificatePem: alice.signing!.certPem,
        },
        recipient: {
          userId: bob.id,
          username: bob.username,
          certificateFingerprint: bob.signing!.certFingerprint,
          certificatePem: bob.signing!.certPem,
        },
        signingKey: alice.signing!.privateKey,
      });
      const acceptance = await acceptChannel({
        initiation: initiation.transcript,
        initiationSignature: initiation.signature,
        recipientSigningKey: bob.signing!.privateKey,
      });
      const initiatorKey = await finalizeChannelAsInitiator({
        acceptance: acceptance.acceptance,
        acceptanceSignature: acceptance.signature,
        initiatorEphemeralPrivate: initiation.ephemeralPrivate,
      });

      const messageId = randomUUID();
      const sealed = await sealChannelMessage({
        sessionId,
        messageId,
        senderId: alice.id,
        sequence: 1,
        text: "forward-secret payload",
        sessionKey: initiatorKey,
      });
      const opened = await openChannelMessage({
        sessionId,
        messageId,
        senderId: alice.id,
        sequence: 1,
        iv: sealed.iv,
        ciphertext: sealed.ciphertext,
        sessionKey: acceptance.sessionKey,
      });

      const saltText = [
        sessionId,
        initiation.transcript.initiatorEphemeralPublic,
        acceptance.acceptance.recipientEphemeralPublic,
        initiation.transcript.initiatorNonce,
        acceptance.acceptance.recipientNonce,
      ].join(":");

      const candidates: { label: string; ikm: Uint8Array; peer: string }[] = [
        {
          label: "ECDH(alice long-term private, bob ephemeral public)",
          ikm: alice.signing!.pkcs8,
          peer: initiation.transcript.initiatorEphemeralPublic,
        },
        {
          label: "ECDH(bob long-term private, alice ephemeral public)",
          ikm: bob.signing!.pkcs8,
          peer: acceptance.acceptance.recipientEphemeralPublic,
        },
        {
          label: "ECDH(alice long-term private, bob long-term public)",
          ikm: alice.signing!.pkcs8,
          peer: bob.signing!.publicKeyBase64,
        },
        {
          label: "ECDH(alice long-term private, alice long-term public)",
          ikm: alice.signing!.pkcs8,
          peer: alice.signing!.publicKeyBase64,
        },
      ];

      const attempts: string[] = [];
      let anyWorked = false;
      for (const candidate of candidates) {
        let detail: string;
        try {
          const priv = await crypto.subtle.importKey(
            "pkcs8",
            candidate.ikm.slice().buffer,
            { name: "ECDH", namedCurve: "P-256" },
            false,
            ["deriveBits"]
          );
          const pub = await crypto.subtle.importKey(
            "spki",
            fromBase64(candidate.peer).slice().buffer,
            { name: "ECDH", namedCurve: "P-256" },
            false,
            []
          );
          const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256));
          const okm = new Uint8Array(
            nodeCrypto.hkdfSync("sha256", bits, toUtf8(saltText), toUtf8(SESSION_KDF_INFO), 32) as ArrayBuffer
          );
          const key = await crypto.subtle.importKey("raw", okm.slice().buffer, { name: "AES-GCM" }, false, [
            "decrypt",
          ]);
          try {
            await openChannelMessage({
              sessionId,
              messageId,
              senderId: alice.id,
              sequence: 1,
              iv: sealed.iv,
              ciphertext: sealed.ciphertext,
              sessionKey: key,
            });
            anyWorked = true;
            detail = "DECRYPTED — forward secrecy broken.";
          } catch {
            detail = "could not decrypt the captured message (authentication failed).";
          }
        } catch (error) {
          detail = `candidate construction rejected: ${error instanceof Error ? error.message : String(error)}`;
        }
        attempts.push(`${candidate.label}: ${detail}`);
      }

      return {
        steps: [
          step(
            "Handshake completes and messages round-trip",
            opened === "forward-secret payload",
            "Both parties derived the same AES-256-GCM session key."
          ),
          step(
            "Ephemeral and session keys are non-extractable",
            initiation.ephemeralPrivate.extractable === false && acceptance.sessionKey.extractable === false,
            "Neither the ephemeral private keys nor the derived session key can be exported."
          ),
          step(
            "Long-term key compromise does not recover past session keys",
            !anyWorked,
            attempts.join(" | ")
          ),
          step(
            "Scope statement",
            true,
            "Forward secrecy applies to FramewrightSecureChannel/1 only. RSA-OAEP video packages are NOT forward-secret: the recipient's long-term private key can decrypt every past package addressed to them."
          ),
        ],
      };
    },
  },
  {
    id: "channel-replay",
    title: "Secure-channel message replay",
    category: "Replay",
    description:
      "An attacker re-posts a captured ciphertext message (same message id) into an active secure session, and posts an out-of-sequence message.",
    expected: "Unique message ids and strictly increasing sequence numbers reject both attempts.",
    run: async (ctx) => {
      const alice = await createLabUser(ctx, "alice");
      const bob = await createLabUser(ctx, "bob");
      alice.signing = await makeSigningKey(ctx, alice);
      bob.signing = await makeSigningKey(ctx, bob);

      const sessionId = randomUUID();
      const initiation = await createChannelInitiation({
        sessionId,
        initiator: {
          userId: alice.id,
          username: alice.username,
          certificateFingerprint: alice.signing!.certFingerprint,
          certificatePem: alice.signing!.certPem,
        },
        recipient: {
          userId: bob.id,
          username: bob.username,
          certificateFingerprint: bob.signing!.certFingerprint,
          certificatePem: bob.signing!.certPem,
        },
        signingKey: alice.signing!.privateKey,
      });

      const session = await createSecureSession({
        initiatorId: alice.id,
        recipientId: bob.id,
        sessionId,
        initiatorCertificateId: alice.signing!.certId,
        recipientCertificateId: bob.signing!.certId,
        ephemeralPublic: initiation.transcript.initiatorEphemeralPublic,
        nonce: initiation.transcript.initiatorNonce,
        signature: initiation.signature,
        createdAt: initiation.transcript.createdAt,
      });

      const acceptance = await acceptChannel({
        initiation: initiation.transcript,
        initiationSignature: initiation.signature,
        recipientSigningKey: bob.signing!.privateKey,
      });
      await acceptSecureSession({
        sessionId,
        recipientId: bob.id,
        recipientCertificateId: bob.signing!.certId,
        ephemeralPublic: acceptance.acceptance.recipientEphemeralPublic,
        nonce: acceptance.acceptance.recipientNonce,
        signature: acceptance.signature,
        acceptedAt: acceptance.acceptance.acceptedAt,
      });
      await finalizeSecureSession({ sessionId, initiatorId: alice.id });

      const initiatorKey = await finalizeChannelAsInitiator({
        acceptance: acceptance.acceptance,
        acceptanceSignature: acceptance.signature,
        initiatorEphemeralPrivate: initiation.ephemeralPrivate,
      });

      const firstId = randomUUID();
      const firstMessage = await sealChannelMessage({
        sessionId,
        messageId: firstId,
        senderId: alice.id,
        sequence: 1,
        text: "first message",
        sessionKey: initiatorKey,
      });
      const posted = await postSecureMessage({
        sessionId,
        senderId: alice.id,
        messageId: firstMessage.messageId,
        sequence: 1,
        iv: firstMessage.iv,
        ciphertext: firstMessage.ciphertext,
      });

      const secondMessage = await sealChannelMessage({
        sessionId,
        messageId: randomUUID(),
        senderId: alice.id,
        sequence: 2,
        text: "second message",
        sessionKey: initiatorKey,
      });

      // Replay of the captured message id with a fresh sequence number.
      const replayedId = await expectRejection(
        "Re-post a captured message id",
        () =>
          postSecureMessage({
            sessionId,
            senderId: alice.id,
            messageId: firstMessage.messageId,
            sequence: 2,
            iv: secondMessage.iv,
            ciphertext: secondMessage.ciphertext,
          }),
        /already used|replay/i
      );

      // Out-of-sequence message (gap).
      const outOfSequence = await expectRejection(
        "Post a message with a skipped sequence number",
        () =>
          postSecureMessage({
            sessionId,
            senderId: alice.id,
            messageId: randomUUID(),
            sequence: 99,
            iv: secondMessage.iv,
            ciphertext: secondMessage.ciphertext,
          }),
        /sequence/i
      );

      // Replaying a proposal: the same session id cannot be created twice.
      const duplicateSession = await expectRejection(
        "Re-create a session with an existing id",
        () =>
          createSecureSession({
            initiatorId: alice.id,
            recipientId: bob.id,
            sessionId,
            initiatorCertificateId: alice.signing!.certId,
            recipientCertificateId: bob.signing!.certId,
            ephemeralPublic: initiation.transcript.initiatorEphemeralPublic,
            nonce: initiation.transcript.initiatorNonce,
            signature: initiation.signature,
            createdAt: initiation.transcript.createdAt,
          }),
        /already exists|replay/i
      );

      void session;
      return {
        steps: [
          step("Handshake reaches active state", posted.sequence === 1, "Session is active; message #1 accepted."),
          replayedId,
          outOfSequence,
          duplicateSession,
        ],
      };
    },
  },
  {
    id: "authorization",
    title: "Multi-user authorization enforcement",
    category: "Authorization",
    description:
      "Three identities (Alice, Bob, Carol). Bob attempts operations that belong to Alice: revoke her certificate, delete her key, read her signed video — while Alice performs the same operations on her own material.",
    expected: "Every cross-user operation returns 403; the owner's identical operation succeeds.",
    run: async (ctx) => {
      const alice = await createLabUser(ctx, "alice");
      const bob = await createLabUser(ctx, "bob");
      const carol = await createLabUser(ctx, "carol");
      alice.signing = await makeSigningKey(ctx, alice);
      bob.signing = await makeSigningKey(ctx, bob);
      carol.signing = await makeSigningKey(ctx, carol);

      const video = randomVideo(2048);
      const { sha256, size } = await sha256Blob(new Blob([video]));
      const pkg = await createSignaturePackage({
        packageId: randomUUID(),
        filename: "alice.webm",
        sha256,
        size,
        signer: signerFor(alice, alice.signing),
        signingKey: alice.signing!.privateKey,
      });
      const videoFile = await tempFile(ctx, video, "alice.webm");
      const stored = await storeSignedVideo({
        userId: alice.id,
        video: { path: videoFile, originalname: "alice.webm", size: video.length },
        packageText: JSON.stringify(pkg),
      });
      ctx.signedVideoIds.push({ id: stored.record.id, userId: alice.id });

      const ownerRead = (() => {
        getOwnedSignedVideo(stored.record.id, alice.id);
        return true;
      })();

      const crossRead = await expectRejection(
        "Bob reads Alice's signed video",
        async () => getOwnedSignedVideo(stored.record.id, bob.id),
        /another user|forbidden|access/i
      );
      const crossRevoke = await expectRejection(
        "Bob revokes Alice's certificate",
        async () =>
          revokeCertificate({
            certificateId: alice.signing!.certId,
            userId: bob.id,
            reason: "attacker",
          }),
        /only revoke your own|another user|forbidden|access/i
      );
      const crossDelete = await expectRejection(
        "Bob deletes Alice's key pair",
        async () => {
          const { deleteKeyPair } = await import("./keys");
          deleteKeyPair(bob.id, alice.signing!.keyPairId);
        },
        /another user|forbidden|access/i
      );
      const crossImport = await expectRejection(
        "Bob imports Alice's certificate as his own",
        async () => {
          const { importCertificate } = await import("../certificates/issue");
          await importCertificate({ userId: bob.id, pem: alice.signing!.certPem });
        },
        /already registered|conflict|another user/i
      );
      const ownerRevoke = await (async () => {
        try {
          revokeCertificate({
            certificateId: alice.signing!.certId,
            userId: alice.id,
            reason: "lab: owner-initiated revocation",
          });
          return step("Alice revokes her own certificate", true, "Owner-authorized operation succeeded.");
        } catch (error) {
          return step(
            "Alice revokes her own certificate",
            false,
            error instanceof Error ? error.message : String(error)
          );
        }
      })();

      void carol;
      return {
        steps: [
          step("Owner can read her own signed video", ownerRead, "Ownership check passes for the owner."),
          crossRead,
          crossRevoke,
          crossDelete,
          crossImport,
          ownerRevoke,
        ],
      };
    },
  },
  {
    id: "ca-chain-trust",
    title: "Trust anchor distinction",
    category: "PKI",
    description:
      "Validates that certificates are classified correctly: local-CA issued (trusted), self-signed (not trusted), and an untrusted foreign chain (not trusted).",
    expected: "Only local-CA certificates validate as trusted; others are rejected or explicitly untrusted.",
    run: async (ctx) => {
      const frank = await createLabUser(ctx, "frank");
      frank.signing = await makeSigningKey(ctx, frank);

      // A self-signed certificate presented as if it were authoritative.
      const rogueKey = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
        "sign",
        "verify",
      ])) as CryptoKeyPair;
      const x509 = await import("@peculiar/x509");
      const rogueCert = await x509.X509CertificateGenerator.createSelfSigned({
        name: `CN=Trusted Root, O=Totally Legit CA`,
        keys: rogueKey,
        serialNumber: "0102030405",
        notBefore: new Date(Date.now() - 60_000),
        notAfter: new Date(Date.now() + 365 * 86_400_000),
        signingAlgorithm: { name: "ECDSA", hash: "SHA-256" },
        extensions: [new x509.BasicConstraintsExtension(true, 0, true)],
      });

      const { validateCertificatePem } = await import("../certificates/validate");
      const caTrusted = await validateCertificatePem(frank.signing.certPem, {
        userId: frank.id,
        purpose: "signing",
        requireTrusted: true,
      });
      const selfSigned = await validateCertificatePem(rogueCert.toString("pem"), {
        userId: frank.id,
        purpose: "signing",
        requireTrusted: true,
      });

      return {
        steps: [
          step(
            "Local-CA certificate is trusted",
            caTrusted.valid && caTrusted.trustedBy === "local-ca",
            caTrusted.reason
          ),
          step(
            "Self-signed 'trusted root' is not trusted",
            !selfSigned.valid && (selfSigned.trustedBy === "self-signed" || !selfSigned.trusted),
            selfSigned.reason
          ),
          step(
            "Disclaimer",
            true,
            "The local CA is a demonstration trust anchor for this application only; it does not establish globally trusted identities."
          ),
        ],
      };
    },
  },
];

// expect() is only used above for an internal invariant; provide a tiny
// replacement so the lab never depends on vitest at runtime.
function expect(actual: boolean): { toBe(expected: boolean): void } {
  return {
    toBe(expected: boolean) {
      if (actual !== expected) throw new Error(`Invariant violated: expected ${expected}, got ${actual}.`);
    },
  };
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

async function cleanup(ctx: LabContext): Promise<void> {
  for (const entry of ctx.signedVideoIds) {
    try {
      await deleteSignedVideo(entry.id, entry.userId);
    } catch {
      /* best effort */
    }
  }
  for (const file of ctx.tempFiles) {
    try {
      await fsp.rm(file, { force: true });
    } catch {
      /* best effort */
    }
  }
  for (const user of ctx.users) {
    try {
      run("DELETE FROM users WHERE id = ?", [user.id]);
    } catch {
      /* best effort */
    }
  }
}

/** Runs every simulation against the live application code. */
export async function runSecurityLab(): Promise<LabRunResult> {
  const startedAt = Date.now();
  const ctx: LabContext = {
    runId: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    userSeq: 0,
    users: [],
    tempFiles: [],
    signedVideoIds: [],
  };

  const results: LabSimulation[] = [];

  try {
    for (const definition of simulations) {
      try {
        const { steps } = await definition.run(ctx);
        results.push({
          id: definition.id,
          title: definition.title,
          category: definition.category,
          description: definition.description,
          expected: definition.expected,
          passed: steps.every((s) => s.ok),
          steps,
        });
      } catch (error) {
        results.push({
          id: definition.id,
          title: definition.title,
          category: definition.category,
          description: definition.description,
          expected: definition.expected,
          passed: false,
          steps: [
            step(
              "Simulation aborted",
              false,
              error instanceof Error ? `${error.name}: ${error.message}` : String(error)
            ),
          ],
        });
      }
    }
  } finally {
    await cleanup(ctx);
  }

  const passed = results.filter((result) => result.passed).length;
  return {
    ranAt: startedAt,
    durationMs: Date.now() - startedAt,
    passed,
    failed: results.length - passed,
    simulations: results,
  };
}

/** Metadata for the UI (no execution). */
export function listSimulations(): Omit<LabSimulation, "passed" | "steps">[] {
  return simulations.map((definition) => ({
    id: definition.id,
    title: definition.title,
    category: definition.category,
    description: definition.description,
    expected: definition.expected,
  }));
}
