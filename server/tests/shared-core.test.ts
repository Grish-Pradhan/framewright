import { describe, expect, it } from "vitest";
import { canonicalize } from "../../shared/canonical";
import { createSignaturePackage, verifySignaturePackage } from "../../shared/signatures";
import { encryptVideoPackage, decryptVideoPackage, readEncryptedPackage } from "../../shared/encryption";
import { createPrivateKeyBackup, restorePrivateKeyBackup } from "../../shared/backup";
import {
  createChannelInitiation,
  acceptChannel,
  finalizeChannelAsInitiator,
  sealChannelMessage,
  openChannelMessage,
  verifyChannelInitiation,
} from "../../shared/session";
import { parseCertificate } from "../../shared/certificates";
import { sha256Blob, publicKeyFingerprint } from "../../shared/hashes";
import { toBase64 } from "../../shared/encoding";
import { issueTestCertificate } from "./helpers/certs";

async function makeSigningIdentity(label: string) {
  const cert = await issueTestCertificate({ label, purpose: "signing" });
  const spki = Uint8Array.from(atob(cert.publicKeyBase64), (c) => c.charCodeAt(0));
  const privateKey = cert.privateKey;
  const publicKey = await crypto.subtle.importKey(
    "spki",
    spki.slice().buffer,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"]
  );
  return { cert, spki, privateKey, publicKey };
}

function signerFor(cert: Awaited<ReturnType<typeof issueTestCertificate>>, userId: string, username: string) {
  return {
    userId,
    username,
    keyFingerprint: cert.publicKeyFingerprint,
    certificateId: "c-" + userId,
    certificateFingerprint: cert.fingerprint,
    certificateSerial: cert.serialNumber,
    certificateSubject: cert.subject,
    certificatePem: cert.pem,
  };
}

describe("shared canonicalization", () => {
  it("is order-independent and deterministic", () => {
    expect(canonicalize({ b: 1, a: 2 })).toBe(canonicalize({ a: 2, b: 1 }));
    expect(canonicalize({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(canonicalize({ z: [{ y: 1, x: 2 }] })).toBe('{"z":[{"x":2,"y":1}]}');
  });
});

describe("signature packages", () => {
  it("round-trips, detects video tampering, package substitution and wrong keys", async () => {
    const alice = await makeSigningIdentity("Alice");
    const mallory = await makeSigningIdentity("Mallory");

    const video = new Blob([new Uint8Array(1024).fill(7)], { type: "video/webm" });
    const { sha256, size } = await sha256Blob(video);

    const pkg = await createSignaturePackage({
      packageId: crypto.randomUUID(),
      filename: "clip.webm",
      sha256,
      size,
      signer: signerFor(alice.cert, "u-alice", "alice"),
      signingKey: alice.privateKey,
    });

    const ok = await verifySignaturePackage(pkg, { sha256, size });
    expect(ok.ok).toBe(true);
    expect(ok.checks.every((c) => c.passed)).toBe(true);

    // Test 1 — video tampering
    const tamperedVideo = await verifySignaturePackage(pkg, { sha256: "0".repeat(64), size });
    expect(tamperedVideo.ok).toBe(false);
    expect(tamperedVideo.reason).toContain("modified");

    // Test 7 — package substitution: metadata changed but signature kept
    const substituted = { ...pkg, packageId: crypto.randomUUID() };
    const subResult = await verifySignaturePackage(substituted, { sha256, size });
    expect(subResult.ok).toBe(false);

    // Test 2 — wrong public key: another identity's certificate
    const wrongKey = { ...pkg, signer: signerFor(mallory.cert, "u-mallory", "mallory") };
    const wrongResult = await verifySignaturePackage(wrongKey, { sha256, size });
    expect(wrongResult.ok).toBe(false);
    expect(wrongResult.checks.some((c) => !c.passed)).toBe(true);
  });

  it("rejects an expired certificate", async () => {
    const alice = await makeSigningIdentity("Expired Alice");
    const video = new Blob([new Uint8Array(16)]);
    const { sha256, size } = await sha256Blob(video);
    const pkg = await createSignaturePackage({
      packageId: crypto.randomUUID(),
      filename: "x.webm",
      sha256,
      size,
      signer: signerFor(alice.cert, "u1", "alice"),
      signingKey: alice.privateKey,
    });
    const afterExpiry = new Date(alice.cert.notAfter + 60_000);
    const res = await verifySignaturePackage(pkg, { sha256, size }, { now: afterExpiry });
    expect(res.ok).toBe(false);
    expect(res.reason).toContain("expired");
  });
});

describe("encrypted packages", () => {
  async function makeRecipient(label: string) {
    const pair = (await crypto.subtle.generateKey(
      { name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["encrypt", "decrypt"]
    )) as CryptoKeyPair;
    const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
    return {
      pair,
      spkiBase64: toBase64(spki),
      fingerprint: await publicKeyFingerprint(spki),
      pkcs8: (await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer,
      label,
    };
  }

  it("round-trips, detects ciphertext tampering and rejects wrong keys", async () => {
    const bob = await makeRecipient("bob");
    const carol = await makeRecipient("carol");

    const video = new Blob([new Uint8Array(5000).fill(9)], { type: "video/webm" });
    const { manifest, blob } = await encryptVideoPackage({
      video,
      packageId: crypto.randomUUID(),
      sender: { userId: "u1", username: "alice", certificateId: null, certificateFingerprint: null, certificatePem: null },
      recipient: {
        userId: "u2",
        username: "bob",
        certificateId: "cert2",
        certificateFingerprint: "fp2",
        certificatePem: null,
        keyFingerprint: bob.fingerprint,
      },
      recipientPublicKeySpki: bob.spkiBase64,
      chunkSize: 1024,
    });
    expect(manifest.encryption.chunkCount).toBe(5);

    const parsed = await readEncryptedPackage(blob);
    expect(parsed.manifest.packageId).toBe(manifest.packageId);

    const decrypted = await decryptVideoPackage({
      packageBlob: blob,
      privateKeyPkcs8: bob.pkcs8,
      expectedKeyFingerprint: bob.fingerprint,
    });
    expect(decrypted.blob.size).toBe(5000);
    expect(decrypted.checks.every((c) => c.passed)).toBe(true);

    // Test 3 — encryption tampering
    const bytes = new Uint8Array(await blob.arrayBuffer());
    bytes[bytes.length - 20] ^= 0xff;
    await expect(
      decryptVideoPackage({
        packageBlob: new Blob([bytes]),
        privateKeyPkcs8: bob.pkcs8,
        expectedKeyFingerprint: bob.fingerprint,
      })
    ).rejects.toThrow(/authentication|modified/i);

    // Test 4 — unauthorized decryption (wrong recipient key)
    await expect(
      decryptVideoPackage({
        packageBlob: blob,
        privateKeyPkcs8: carol.pkcs8,
        expectedKeyFingerprint: carol.fingerprint,
      })
    ).rejects.toThrow(/different recipient|wrong private key/i);

    // Manifest tampering changes the chunk AAD → authentication failure
    const parsedPkg = await readEncryptedPackage(blob);
    const text = await blob.slice(12, parsedPkg.chunkOffset).text();
    expect(text).toContain(parsedPkg.manifest.packageId);
    const evilManifest = JSON.parse(text);
    evilManifest.recipient.username = "carol";
    const evilText = JSON.stringify(evilManifest);
    const evilLength = new Uint8Array(4);
    new DataView(evilLength.buffer).setUint32(0, evilText.length);
    const evilBytes = new Uint8Array([
      ...new TextEncoder().encode("FWENC001"),
      ...evilLength,
      ...new TextEncoder().encode(evilText),
      ...new Uint8Array(await blob.slice(parsedPkg.chunkOffset).arrayBuffer()),
    ]);
    await expect(
      decryptVideoPackage({
        packageBlob: new Blob([evilBytes]),
        privateKeyPkcs8: bob.pkcs8,
        expectedKeyFingerprint: bob.fingerprint,
      })
    ).rejects.toThrow();
  });
});

describe("private key backups", () => {
  it("round-trips with the right password and fails with the wrong one", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
    const spkiB64 = toBase64(spki);
    const fingerprint = await publicKeyFingerprint(spki);

    const backup = await createPrivateKeyBackup({
      keyType: "signing",
      algorithm: "ECDSA-P256",
      keyId: "k1",
      label: "test",
      pkcs8,
      publicKeyBase64: spkiB64,
      keyFingerprint: fingerprint,
      password: "correct horse battery staple",
    });
    expect(backup.ciphertext).not.toContain(spkiB64);

    const restored = await restorePrivateKeyBackup(backup, "correct horse battery staple");
    expect(restored.keyFingerprint).toBe(fingerprint);
    await expect(restorePrivateKeyBackup(backup, "wrong password")).rejects.toThrow(/password|tampered/i);

    const msg = new TextEncoder().encode("hello");
    const verifyKey = await crypto.subtle.importKey("spki", spki.slice().buffer, { name: "ECDSA", namedCurve: "P-256" }, false, [
      "verify",
    ]);
    const sig1 = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, msg);
    const sig2 = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, restored.privateKey, msg);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifyKey, sig1, msg)).toBe(true);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifyKey, sig2, msg)).toBe(true);
  });
});

describe("secure channel (forward secrecy)", () => {
  it("completes an authenticated handshake and exchanges messages", async () => {
    const alice = await makeSigningIdentity("alice");
    const bob = await makeSigningIdentity("bob");
    const sessionId = crypto.randomUUID();

    const initiation = await createChannelInitiation({
      sessionId,
      initiator: { userId: "a", username: "alice", certificateFingerprint: alice.cert.fingerprint, certificatePem: alice.cert.pem },
      recipient: { userId: "b", username: "bob", certificateFingerprint: bob.cert.fingerprint, certificatePem: bob.cert.pem },
      signingKey: alice.privateKey,
    });

    expect(await verifyChannelInitiation({ initiation: initiation.transcript, signatureBase64: initiation.signature })).toBe(true);

    const acceptance = await acceptChannel({
      initiation: initiation.transcript,
      initiationSignature: initiation.signature,
      recipientSigningKey: bob.privateKey,
    });
    const keyA = await finalizeChannelAsInitiator({
      acceptance: acceptance.acceptance,
      acceptanceSignature: acceptance.signature,
      initiatorEphemeralPrivate: initiation.ephemeralPrivate,
    });

    const sealed = await sealChannelMessage({
      sessionId,
      messageId: crypto.randomUUID(),
      senderId: "a",
      sequence: 1,
      text: "hello bob",
      sessionKey: keyA,
    });
    expect(
      await openChannelMessage({
        sessionId,
        messageId: sealed.messageId,
        senderId: "a",
        sequence: 1,
        iv: sealed.iv,
        ciphertext: sealed.ciphertext,
        sessionKey: acceptance.sessionKey,
      })
    ).toBe("hello bob");

    // Tampered AAD (different sequence) must fail
    await expect(
      openChannelMessage({
        sessionId,
        messageId: sealed.messageId,
        senderId: "a",
        sequence: 2,
        iv: sealed.iv,
        ciphertext: sealed.ciphertext,
        sessionKey: acceptance.sessionKey,
      })
    ).rejects.toThrow();
  });

  it("rejects a substituted ephemeral key (MITM)", async () => {
    const alice = await makeSigningIdentity("alice");
    const bob = await makeSigningIdentity("bob");
    const sessionId = crypto.randomUUID();

    const initiation = await createChannelInitiation({
      sessionId,
      initiator: { userId: "a", username: "alice", certificateFingerprint: alice.cert.fingerprint, certificatePem: alice.cert.pem },
      recipient: { userId: "b", username: "bob", certificateFingerprint: bob.cert.fingerprint, certificatePem: bob.cert.pem },
      signingKey: alice.privateKey,
    });

    // Attacker swaps in their own ephemeral public key but reuses Alice's signature.
    const malloryEphemeral = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, [
      "deriveBits",
    ])) as CryptoKeyPair;
    const forged = {
      ...initiation.transcript,
      initiatorEphemeralPublic: toBase64(new Uint8Array(await crypto.subtle.exportKey("spki", malloryEphemeral.publicKey))),
    };
    expect(
      await verifyChannelInitiation({ initiation: forged, signatureBase64: initiation.signature })
    ).toBe(false);
    await expect(
      acceptChannel({ initiation: forged, initiationSignature: initiation.signature, recipientSigningKey: bob.privateKey })
    ).rejects.toThrow(/signature/i);
  });
});

describe("certificate parsing", () => {
  it("parses an issued certificate", async () => {
    const identity = await makeSigningIdentity("parse");
    const parsed = await parseCertificate(identity.cert.pem);
    expect(parsed.publicKeyAlgorithm).toBe("ec");
    expect(parsed.fingerprint).toBe(identity.cert.fingerprint);
    expect(parsed.serialNumber.toLowerCase()).toBe(identity.cert.serialNumber.toLowerCase());
    expect(parsed.isCa).toBe(false);
  });

  it("rejects garbage", async () => {
    await expect(parseCertificate("not a certificate")).rejects.toThrow();
  });
});
