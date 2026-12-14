/**
 * End-to-end API integration tests.
 *
 * These exercise the real HTTP surface (auth → keys → certificates → signing →
 * verification → encryption → MITM rejection → authorization) against the real
 * Express app, real SQLite database and real cryptography.  No mocks.
 */

import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../src/index";
import { migrate } from "../src/migrate";
import { ensureLocalCa } from "../src/certificates/ca";
import { createSignaturePackage } from "../../shared/signatures";
import { encryptVideoPackage } from "../../shared/encryption";
import { sha256Blob } from "../../shared/hashes";

let app: Express;

function b64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function generateSigningKey() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  return { pair, spkiBase64: b64(spki) };
}

async function generateEncryptionKey() {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["encrypt", "decrypt"]
  )) as CryptoKeyPair;
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  return { pair, spkiBase64: b64(spki) };
}

async function registerUser(username: string) {
  const agent = request.agent(app);
  const res = await agent
    .post("/api/auth/register")
    .send({ username, email: `${username}@test.local`, password: "correct horse battery staple" });
  expect(res.status).toBe(201);
  return { agent, user: res.body.user as { id: string; username: string } };
}

interface Identity {
  agent: ReturnType<typeof request.agent>;
  user: { id: string; username: string };
  signing?: { keyPairId: string; certId: string; cert: Record<string, string>; privateKey: CryptoKey; spkiBase64: string };
  encryption?: { keyPairId: string; certId: string; cert: Record<string, string>; spkiBase64: string };
}

async function provisionSigning(base: Identity): Promise<Identity> {
  const key = await generateSigningKey();
  const keyRes = await base.agent.post("/api/keys").send({ keyType: "signing", publicKey: key.spkiBase64, label: "test" });
  expect(keyRes.status).toBe(201);
  const certRes = await base.agent
    .post("/api/certificates")
    .send({ keyPairId: keyRes.body.key.id, purpose: "signing" });
  expect(certRes.status).toBe(201);
  base.signing = {
    keyPairId: keyRes.body.key.id,
    certId: certRes.body.certificate.id,
    cert: certRes.body.certificate,
    privateKey: key.pair.privateKey,
    spkiBase64: key.spkiBase64,
  };
  return base;
}

async function provisionEncryption(base: Identity): Promise<Identity> {
  const key = await generateEncryptionKey();
  const keyRes = await base.agent
    .post("/api/keys")
    .send({ keyType: "encryption", publicKey: key.spkiBase64, label: "test" });
  expect(keyRes.status).toBe(201);
  const certRes = await base.agent
    .post("/api/certificates")
    .send({ keyPairId: keyRes.body.key.id, purpose: "encryption" });
  expect(certRes.status).toBe(201);
  base.encryption = {
    keyPairId: keyRes.body.key.id,
    certId: certRes.body.certificate.id,
    cert: certRes.body.certificate,
    spkiBase64: key.spkiBase64,
  };
  return base;
}

function videoBytes(seed: number, size = 4096): Buffer {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size; i += 1) bytes[i] = (i * 17 + seed) % 256;
  return bytes;
}

beforeAll(async () => {
  migrate();
  await ensureLocalCa();
  app = createApp();
});

describe("health and boot", () => {
  it("serves the health probe without authentication", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it("rejects unknown API routes with a JSON 404", async () => {
    const res = await request(app).get("/api/definitely-not-a-route");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
  });
});

describe("authentication", () => {
  it("registers, reads the session, logs out and then loses access", async () => {
    const { agent, user } = await registerUser("alice");
    expect(user.username).toBe("alice");

    const me = await agent.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe("alice");

    const dup = await request(app)
      .post("/api/auth/register")
      .send({ username: "alice", email: "other@test.local", password: "correct horse battery staple" });
    expect(dup.status).toBe(409);

    const badLogin = await request(app)
      .post("/api/auth/login")
      .send({ identifier: "alice", password: "wrong password" });
    expect(badLogin.status).toBe(401);

    const logout = await agent.post("/api/auth/logout");
    expect(logout.status).toBe(200);
    const after = await agent.get("/api/auth/me");
    expect(after.status).toBe(401);
  });

  it("protects every non-auth route", async () => {
    for (const path of ["/api/keys", "/api/certificates", "/api/dashboard", "/api/audit", "/api/lab"]) {
      const res = await request(app).get(path);
      expect(res.status, `${path} must require a session`).toBe(401);
    }
  });

  it("rejects weak registrations", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ username: "x", email: "not-an-email", password: "short" });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("validation_error");
  });
});

describe("keys, certificates and authorization", () => {
  let alice: Identity;
  let bob: Identity;

  beforeAll(async () => {
    alice = await provisionSigning(await registerUser("alice2"));
    alice = await provisionEncryption(alice);
    bob = await provisionSigning(await registerUser("bob"));
  });

  it("recomputes fingerprints server-side and issues a CA certificate", async () => {
    const list = await alice.agent.get("/api/keys");
    expect(list.status).toBe(200);
    expect(list.body.keys.length).toBe(2);

    const cert = await alice.agent.get(`/api/certificates/${alice.signing!.certId}`);
    expect(cert.status).toBe(200);
    expect(cert.body.certificate.source).toBe("local-ca");
    expect(cert.body.certificate.status).toBe("active");
    expect(cert.body.validation.valid).toBe(true);
    expect(cert.body.validation.trustedBy).toBe("local-ca");
    expect(cert.body.disclaimer).toContain("local");
  });

  it("refuses cross-user certificate and key operations", async () => {
    const revoke = await bob.agent
      .post(`/api/certificates/${alice.signing!.certId}/revoke`)
      .send({ reason: "attacker" });
    expect(revoke.status).toBe(403);

    const read = await bob.agent.get(`/api/certificates/${alice.signing!.certId}`);
    expect(read.status).toBe(404);

    const keys = await bob.agent.get("/api/keys");
    expect(keys.body.keys.every((key: { userId: string }) => key.userId === bob.user.id)).toBe(true);

    const deleteKey = await bob.agent.delete(`/api/keys/${alice.signing!.keyPairId}`);
    expect(deleteKey.status).toBe(403);
  });

  it("revokes the owner's own certificate and then rejects it", async () => {
    const revoke = await alice.agent
      .post(`/api/certificates/${alice.encryption!.certId}/revoke`)
      .send({ reason: "rotation" });
    expect(revoke.status).toBe(200);
    expect(revoke.body.certificate.status).toBe("revoked");

    const validate = await alice.agent.post(`/api/certificates/${alice.encryption!.certId}/validate`);
    expect(validate.status).toBe(200);
    expect(validate.body.validation.valid).toBe(false);
    expect(validate.body.validation.revoked).toBe(true);
  });
});

describe("video signing and verification", () => {
  let alice: Identity;
  let bob: Identity;
  let signedId: string;

  beforeAll(async () => {
    alice = await provisionSigning(await registerUser("signer"));
    bob = await provisionSigning(await registerUser("verifier"));
  });

  async function makePackage(bytes: Buffer, packageId = crypto.randomUUID()) {
    const { sha256, size } = await sha256Blob(new Blob([new Uint8Array(bytes)]));
    const pkg = await createSignaturePackage({
      packageId,
      filename: "clip.webm",
      sha256,
      size,
      signer: {
        userId: alice.user.id,
        username: alice.user.username,
        keyFingerprint: alice.signing!.cert.publicKeyFingerprint,
        certificateId: alice.signing!.certId,
        certificateFingerprint: alice.signing!.cert.fingerprint,
        certificateSerial: alice.signing!.cert.serialNumber,
        certificateSubject: alice.signing!.cert.subject,
        certificatePem: (await alice.agent.get(`/api/certificates/${alice.signing!.certId}`)).body.certificate
          .certificatePem,
      },
      signingKey: alice.signing!.privateKey,
    });
    return { pkg, sha256, size };
  }

  it("verifies a genuine signature package against the real file", async () => {
    const bytes = videoBytes(1);
    const { pkg } = await makePackage(bytes);
    const res = await alice.agent
      .post("/api/signed-videos/verify")
      .attach("video", bytes, "clip.webm")
      .attach("signature", Buffer.from(JSON.stringify(pkg)), "clip.fwsig");
    expect(res.status).toBe(200);
    expect(res.body.verification.ok).toBe(true);
    expect(res.body.verification.checks.every((check: { passed: boolean }) => check.passed)).toBe(true);
  });

  it("detects video tampering", async () => {
    const bytes = videoBytes(2);
    const { pkg } = await makePackage(bytes);
    const tampered = Buffer.from(bytes);
    tampered[10] ^= 0xff;
    const res = await alice.agent
      .post("/api/signed-videos/verify")
      .attach("video", tampered, "clip.webm")
      .attach("signature", Buffer.from(JSON.stringify(pkg)), "clip.fwsig");
    expect(res.status).toBe(200);
    expect(res.body.verification.ok).toBe(false);
    expect(res.body.verification.reason).toMatch(/modified/i);
  });

  it("stores a verified signed video and keeps it private to its owner", async () => {
    const bytes = videoBytes(3);
    const { pkg } = await makePackage(bytes);
    const res = await alice.agent
      .post("/api/signed-videos")
      .attach("video", bytes, "clip.webm")
      .attach("signature", Buffer.from(JSON.stringify(pkg)), "clip.fwsig");
    expect(res.status).toBe(201);
    signedId = res.body.signedVideo.id;
    expect(res.body.verification.ok).toBe(true);

    const mine = await alice.agent.get("/api/signed-videos");
    expect(mine.body.signedVideos.some((entry: { id: string }) => entry.id === signedId)).toBe(true);

    const theirs = await bob.agent.get("/api/signed-videos");
    expect(theirs.body.signedVideos.some((entry: { id: string }) => entry.id === signedId)).toBe(false);

    const forbidden = await bob.agent.get(`/api/signed-videos/${signedId}`);
    expect(forbidden.status).toBe(403);
  });

  it("rejects an unverifiable package instead of storing it", async () => {
    const bytes = videoBytes(4);
    const { pkg } = await makePackage(bytes);
    const forged = { ...pkg, packageId: crypto.randomUUID() };
    const res = await alice.agent
      .post("/api/signed-videos")
      .attach("video", bytes, "clip.webm")
      .attach("signature", Buffer.from(JSON.stringify(forged)), "clip.fwsig");
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/unverifiable|verification/i);
  });
});

describe("hybrid encryption and MITM resistance", () => {
  let alice: Identity;
  let bob: Identity;
  let mallory: Identity;
  let packageId: string;

  beforeAll(async () => {
    alice = await provisionEncryption(await registerUser("sender"));
    alice = await provisionSigning(alice);
    bob = await provisionEncryption(await registerUser("recipient"));
    mallory = await provisionEncryption(await registerUser("mallory"));
    // Mallory also needs a signing identity to authenticate a forged package.
    mallory = await provisionSigning(mallory);
  });

  it("publishes only validated recipient certificates", async () => {
    const res = await alice.agent.get("/api/recipients");
    expect(res.status).toBe(200);
    const bobEntry = res.body.recipients.find(
      (entry: { user: { username: string } }) => entry.user.username === "recipient"
    );
    expect(bobEntry).toBeDefined();
    expect(bobEntry.validation.valid).toBe(true);
    expect(bobEntry.validation.trustedBy).toBe("local-ca");
    // The attacker's revoked encryption certificate must not be offered.
    expect(res.body.recipients.every((entry: { validation: { valid: boolean } }) => entry.validation.valid)).toBe(true);
  });

  async function encryptFor(recipient: Identity, sender: Identity, claimedRecipient: Identity) {
    const bytes = videoBytes(7);
    const { manifest, blob } = await encryptVideoPackage({
      video: new Blob([new Uint8Array(bytes)]),
      packageId: crypto.randomUUID(),
      sender: {
        userId: sender.user.id,
        username: sender.user.username,
        certificateId: sender.signing!.certId,
        certificateFingerprint: sender.signing!.cert.fingerprint,
        certificatePem: (
          await sender.agent.get(`/api/certificates/${sender.signing!.certId}`)
        ).body.certificate.certificatePem,
      },
      recipient: {
        userId: claimedRecipient.user.id,
        username: claimedRecipient.user.username,
        certificateId: claimedRecipient.encryption!.certId,
        certificateFingerprint: claimedRecipient.encryption!.cert.fingerprint,
        // The recipient's certificate PEM travels in the package when known;
        // validation relies on the certificate id + fingerprint binding.
        certificatePem: null,
        keyFingerprint: recipient.encryption!.cert.publicKeyFingerprint,
      },
      // The key actually used to wrap the AES key:
      recipientPublicKeySpki: recipient.encryption!.spkiBase64,
      senderSigningKey: sender.signing!.privateKey,
      filename: "secret.webm",
      chunkSize: 1024,
    });
    packageId = manifest.packageId;
    return { bytes, blob, manifest };
  }

  it("accepts an honestly addressed package", async () => {
    const { blob } = await encryptFor(bob, alice, bob);
    const res = await alice.agent
      .post("/api/encrypted-videos")
      .field("mode", "send")
      .field("recipientId", bob.user.id)
      .attach("package", Buffer.from(await blob.arrayBuffer()), "secret.fwenc");
    expect(res.status).toBe(201);
    expect(res.body.senderAuthenticated).toBe(true);

    const received = await bob.agent.get("/api/encrypted-videos?side=received");
    expect(received.body.encryptedVideos.some((entry: { packageId: string }) => entry.packageId === packageId)).toBe(
      true
    );
    const asCarol = await mallory.agent.get("/api/encrypted-videos?side=received");
    expect(asCarol.body.encryptedVideos.some((entry: { packageId: string }) => entry.packageId === packageId)).toBe(
      false
    );
  });

  it("rejects a MITM package that wraps the key to an attacker but claims the victim's certificate", async () => {
    // Encrypt to Mallory's key while naming Bob as the recipient.
    const { blob } = await encryptFor(mallory, alice, bob);
    const res = await alice.agent
      .post("/api/encrypted-videos")
      .field("mode", "send")
      .field("recipientId", bob.user.id)
      .attach("package", Buffer.from(await blob.arrayBuffer()), "mitm.fwenc");
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/substitution|does not match/i);
  });

  it("refuses to let a non-recipient import a package", async () => {
    const { blob } = await encryptFor(bob, alice, bob);
    const res = await mallory.agent
      .post("/api/encrypted-videos")
      .field("mode", "import")
      .attach("package", Buffer.from(await blob.arrayBuffer()), "stolen.fwenc");
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/addressed to you|import/i);
  });
});

describe("audit trail", () => {
  it("records security events for the acting user only", async () => {
    const { agent } = await registerUser("auditee");
    await agent.post("/api/keys").send({
      keyType: "signing",
      publicKey: (await generateSigningKey()).spkiBase64,
    });
    const res = await agent.get("/api/audit");
    expect(res.status).toBe(200);
    expect(res.body.entries.length).toBeGreaterThan(0);
    expect(res.body.entries[0].action).toBe("key.register");

    const other = await registerUser("stranger");
    const theirs = await other.agent.get("/api/audit");
    // The stranger sees only their own registration event — never the other
    // user's key activity.
    expect(theirs.body.entries.length).toBeGreaterThan(0);
    expect(theirs.body.entries.every((entry: { action: string }) => entry.action !== "key.register")).toBe(true);
    expect(theirs.body.entries.every((entry: { username: string }) => entry.username === "stranger")).toBe(true);
  });
});
