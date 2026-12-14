/**
 * Authenticated ephemeral ECDH secure-channel protocol
 * (`FramewrightSecureChannel/1`).
 *
 * Purpose: provide **forward secrecy** for small secure messages exchanged
 * between two registered identities.  This is deliberately a *separate*
 * protocol from the RSA-OAEP video-file encryption workflow, which provides no
 * forward secrecy at all (see `shared/encryption.ts`).
 *
 * Handshake (both directions authenticated with long-term ECDSA keys):
 *
 *   1. Initiator generates an ephemeral ECDH P-256 key pair, creates a
 *      transcript binding session id, both certified identities, their
 *      certificate fingerprints, the ephemeral public key, a nonce and a
 *      timestamp — and signs it with their long-term signing key.
 *   2. Recipient validates the initiator's certificate and signature, then
 *      generates their *own* ephemeral key pair, computes
 *      `shared = ECDH(theirEphemeralPrivate, initiatorEphemeralPublic)`, derives
 *      `sessionKey = HKDF-SHA-256(shared, salt, info)`, and signs an extended
 *      transcript including their ephemeral public key and acceptance time.
 *   3. Initiator validates the recipient's certificate and signature, computes
 *      the same shared secret from their ephemeral private key, and derives the
 *      same session key.
 *   4. Ephemeral private keys are destroyed immediately after the session key
 *      is derived and stored as a *non-extractable* AES-256-GCM key.
 *
 * Why this gives forward secrecy: the long-term keys only *authenticate* the
 * exchange, they are never an input to the key derivation.  The session key is
 * a function of two ephemeral key pairs that are discarded.  Consequently,
 * later compromise of a long-term signing key (or of the RSA-OAEP encryption
 * key) lets an attacker impersonate a party in the *future* but does not let
 * them derive any past session key, and therefore not decrypt any past message.
 *
 * The honest limitation: a compromise of the endpoint *while a session is
 * live* exposes that session, because the derived key must exist in memory to
 * encrypt/decrypt.  Forward secrecy protects *past* sessions, not the current
 * one.
 */

import { SECURE_CHANNEL_PROTOCOL, SESSION_KDF_INFO } from "./constants";
import { fromBase64, toBase64, toUtf8 } from "./encoding";
import { canonicalize } from "./canonical";
import { importVerificationKey, parseCertificate } from "./certificates";

export interface ChannelParty {
  userId: string;
  username: string;
  certificateFingerprint: string;
  certificatePem: string;
}

export interface ChannelInitiation {
  protocol: typeof SECURE_CHANNEL_PROTOCOL;
  sessionId: string;
  initiator: ChannelParty;
  recipient: ChannelParty;
  initiatorEphemeralPublic: string;
  initiatorNonce: string;
  createdAt: string;
}

export interface ChannelAcceptance extends ChannelInitiation {
  recipientEphemeralPublic: string;
  recipientNonce: string;
  acceptedAt: string;
}

export interface ChannelHandshakeResult {
  ephemeralPrivate: CryptoKey;
  ephemeralPublic: string;
  nonce: string;
  signature: string;
  transcript: ChannelInitiation;
}

function transcript1(init: ChannelInitiation): string {
  return canonicalize({
    protocol: init.protocol,
    sessionId: init.sessionId,
    initiator: {
      userId: init.initiator.userId,
      username: init.initiator.username,
      certificateFingerprint: init.initiator.certificateFingerprint,
    },
    recipient: {
      userId: init.recipient.userId,
      username: init.recipient.username,
      certificateFingerprint: init.recipient.certificateFingerprint,
    },
    initiatorEphemeralPublic: init.initiatorEphemeralPublic,
    initiatorNonce: init.initiatorNonce,
    createdAt: init.createdAt,
  });
}

function transcript2(acceptance: ChannelAcceptance): string {
  return canonicalize({
    protocol: acceptance.protocol,
    sessionId: acceptance.sessionId,
    initiator: {
      userId: acceptance.initiator.userId,
      username: acceptance.initiator.username,
      certificateFingerprint: acceptance.initiator.certificateFingerprint,
    },
    recipient: {
      userId: acceptance.recipient.userId,
      username: acceptance.recipient.username,
      certificateFingerprint: acceptance.recipient.certificateFingerprint,
    },
    initiatorEphemeralPublic: acceptance.initiatorEphemeralPublic,
    initiatorNonce: acceptance.initiatorNonce,
    createdAt: acceptance.createdAt,
    recipientEphemeralPublic: acceptance.recipientEphemeralPublic,
    recipientNonce: acceptance.recipientNonce,
    acceptedAt: acceptance.acceptedAt,
  });
}

async function generateEphemeralKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
}

async function exportPublic(keyPair: CryptoKeyPair): Promise<string> {
  return toBase64(new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey)));
}

function randomNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return toBase64(bytes);
}

async function signTranscript(signingKey: CryptoKey, text: string): Promise<string> {
  return toBase64(
    new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signingKey, toUtf8(text)))
  );
}

/** Verifies a transcript signature against a certificate's public key. */
export async function verifyTranscriptSignature(
  certificatePem: string,
  text: string,
  signatureBase64: string
): Promise<boolean> {
  try {
    const cert = await parseCertificate(certificatePem);
    const key = await importVerificationKey(cert.publicKey);
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      fromBase64(signatureBase64).slice().buffer,
      toUtf8(text)
    );
  } catch {
    return false;
  }
}

/** Step 1 — initiator creates a signed session proposal. */
export async function createChannelInitiation(input: {
  sessionId: string;
  initiator: ChannelParty;
  recipient: ChannelParty;
  signingKey: CryptoKey;
  now?: Date;
}): Promise<ChannelHandshakeResult & { transcript: ChannelInitiation }> {
  const keyPair = await generateEphemeralKeyPair();
  const transcript: ChannelInitiation = {
    protocol: SECURE_CHANNEL_PROTOCOL,
    sessionId: input.sessionId,
    initiator: input.initiator,
    recipient: input.recipient,
    initiatorEphemeralPublic: await exportPublic(keyPair),
    initiatorNonce: randomNonce(),
    createdAt: (input.now ?? new Date()).toISOString(),
  };
  const signature = await signTranscript(input.signingKey, transcript1(transcript));
  return {
    ephemeralPrivate: keyPair.privateKey,
    ephemeralPublic: transcript.initiatorEphemeralPublic,
    nonce: transcript.initiatorNonce,
    signature,
    transcript,
  };
}

/** Verifies an initiation transcript signature (used by the recipient). */
export async function verifyChannelInitiation(input: {
  initiation: ChannelInitiation;
  signatureBase64: string;
}): Promise<boolean> {
  return verifyTranscriptSignature(
    input.initiation.initiator.certificatePem,
    transcript1(input.initiation),
    input.signatureBase64
  );
}

export interface ChannelAcceptanceResult {
  ephemeralPublic: string;
  nonce: string;
  signature: string;
  acceptance: ChannelAcceptance;
  /** Non-extractable AES-256-GCM key for this session. */
  sessionKey: CryptoKey;
  /** Ephemeral private key — destroy as soon as possible. */
  ephemeralPrivate: CryptoKey;
}

/**
 * Step 2 — recipient accepts: verifies the initiator, derives the session key
 * and signs the extended transcript.
 */
export async function acceptChannel(input: {
  initiation: ChannelInitiation;
  initiationSignature: string;
  recipientSigningKey: CryptoKey;
  now?: Date;
}): Promise<ChannelAcceptanceResult> {
  const initiatorOk = await verifyChannelInitiation({
    initiation: input.initiation,
    signatureBase64: input.initiationSignature,
  });
  if (!initiatorOk) {
    throw new Error("Initiator signature could not be verified with the initiator's certificate.");
  }

  const keyPair = await generateEphemeralKeyPair();
  const acceptance: ChannelAcceptance = {
    ...input.initiation,
    recipientEphemeralPublic: await exportPublic(keyPair),
    recipientNonce: randomNonce(),
    acceptedAt: (input.now ?? new Date()).toISOString(),
  };

  // shared = ECDH(our ephemeral private, initiator ephemeral public)
  const peerPublic = await crypto.subtle.importKey(
    "spki",
    fromBase64(acceptance.initiatorEphemeralPublic).slice().buffer,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: peerPublic },
    keyPair.privateKey,
    256
  );

  const sessionKey = await deriveSessionKey(sharedBits, acceptance);
  const signature = await signTranscript(input.recipientSigningKey, transcript2(acceptance));

  // Wipe the shared secret bytes; the session key remains non-extractable.
  new Uint8Array(sharedBits).fill(0);

  return {
    ephemeralPublic: acceptance.recipientEphemeralPublic,
    nonce: acceptance.recipientNonce,
    signature,
    acceptance,
    sessionKey,
    ephemeralPrivate: keyPair.privateKey,
  };
}

/** Step 3 — initiator validates the acceptance and derives the same session key. */
export async function finalizeChannelAsInitiator(input: {
  acceptance: ChannelAcceptance;
  acceptanceSignature: string;
  initiatorEphemeralPrivate: CryptoKey;
}): Promise<CryptoKey> {
  const recipientOk = await verifyTranscriptSignature(
    input.acceptance.recipient.certificatePem,
    transcript2(input.acceptance),
    input.acceptanceSignature
  );
  if (!recipientOk) {
    throw new Error("Recipient signature could not be verified with the recipient's certificate.");
  }

  const peerPublic = await crypto.subtle.importKey(
    "spki",
    fromBase64(input.acceptance.recipientEphemeralPublic).slice().buffer,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: peerPublic },
    input.initiatorEphemeralPrivate,
    256
  );
  const sessionKey = await deriveSessionKey(sharedBits, input.acceptance);
  new Uint8Array(sharedBits).fill(0);
  return sessionKey;
}

/**
 * HKDF-SHA-256 → AES-256-GCM session key.
 * Salt binds the whole handshake (both ephemeral public keys and nonces) so a
 * session key cannot be transplanted onto another session.
 */
async function deriveSessionKey(sharedSecret: ArrayBuffer, handshake: ChannelAcceptance): Promise<CryptoKey> {
  const salt = toUtf8(
    [
      handshake.sessionId,
      handshake.initiatorEphemeralPublic,
      handshake.recipientEphemeralPublic,
      handshake.initiatorNonce,
      handshake.recipientNonce,
    ].join(":")
  );
  const material = await crypto.subtle.importKey("raw", sharedSecret, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: salt.slice().buffer, info: toUtf8(SESSION_KDF_INFO) },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export interface ChannelMessagePayload {
  protocol: typeof SECURE_CHANNEL_PROTOCOL;
  sessionId: string;
  messageId: string;
  senderId: string;
  sequence: number;
}

export interface SealedChannelMessage {
  messageId: string;
  sequence: number;
  iv: string;
  ciphertext: string;
  createdAt: string;
}

/** Encrypts one channel message with AES-256-GCM and canonical AAD. */
export async function sealChannelMessage(input: {
  sessionId: string;
  messageId: string;
  senderId: string;
  sequence: number;
  text: string;
  sessionKey: CryptoKey;
  now?: Date;
}): Promise<SealedChannelMessage> {
  const aad: ChannelMessagePayload = {
    protocol: SECURE_CHANNEL_PROTOCOL,
    sessionId: input.sessionId,
    messageId: input.messageId,
    senderId: input.senderId,
    sequence: input.sequence,
  };
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv.slice().buffer, additionalData: toUtf8(canonicalize(aad)), tagLength: 128 },
    input.sessionKey,
    toUtf8(input.text)
  );
  return {
    messageId: input.messageId,
    sequence: input.sequence,
    iv: toBase64(iv),
    ciphertext: toBase64(ciphertext),
    createdAt: (input.now ?? new Date()).toISOString(),
  };
}

/** Decrypts one channel message, validating the canonical AAD. */
export async function openChannelMessage(input: {
  sessionId: string;
  messageId: string;
  senderId: string;
  sequence: number;
  iv: string;
  ciphertext: string;
  sessionKey: CryptoKey;
}): Promise<string> {
  const aad: ChannelMessagePayload = {
    protocol: SECURE_CHANNEL_PROTOCOL,
    sessionId: input.sessionId,
    messageId: input.messageId,
    senderId: input.senderId,
    sequence: input.sequence,
  };
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: fromBase64(input.iv).slice().buffer,
      additionalData: toUtf8(canonicalize(aad)),
      tagLength: 128,
    },
    input.sessionKey,
    fromBase64(input.ciphertext).slice().buffer
  );
  return new TextDecoder().decode(plain);
}

/** Transcript text getters — exported so tests can reproduce the exact strings. */
export const transcripts = { first: transcript1, second: transcript2 };
