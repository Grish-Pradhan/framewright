/**
 * Secure-channel service: server-side validation of the authenticated ephemeral
 * ECDH handshake.
 *
 * The server acts as an *untrusted relay*: it validates signatures, identity
 * bindings and one-time state transitions, but it never receives ephemeral
 * private keys or session keys, and it only ever stores ciphertext.
 *
 * One-time rules enforced here (replay protection):
 *   - a session id can be created exactly once,
 *   - acceptance is `pending → accepted` exactly once,
 *   - finalisation is `accepted → active` exactly once,
 *   - message sequence numbers must increase strictly by one, and a message id
 *     can be posted at most once per session.
 */

import { all, get, run } from "../db";
import { audit } from "../audit";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { getCertificateRow, readCertificatePem } from "../certificates/issue";
import { validateCertificateRow } from "../certificates/validate";
import {
  verifyChannelInitiation,
  verifyTranscriptSignature,
  transcripts,
  type ChannelAcceptance,
  type ChannelInitiation,
} from "../../../shared/session";
import type { SecureMessageRecord, SecureSessionRecord } from "../../../shared/types";

interface SessionRow {
  id: string;
  initiator_id: string;
  recipient_id: string;
  initiator_certificate_id: string;
  recipient_certificate_id: string | null;
  initiator_username: string;
  recipient_username: string;
  initiator_ephemeral_public: string;
  initiator_nonce: string;
  initiator_signature: string;
  initiator_created_at: number;
  status: SecureSessionRecord["status"];
  recipient_ephemeral_public: string | null;
  recipient_nonce: string | null;
  recipient_signature: string | null;
  accepted_at: number | null;
  message_count?: number;
  last_message_at?: number | null;
  last_sequence?: number;
}

function toSessionRecord(row: SessionRow): SecureSessionRecord {
  return {
    id: row.id,
    initiatorId: row.initiator_id,
    recipientId: row.recipient_id,
    initiatorCertificateId: row.initiator_certificate_id,
    recipientCertificateId: row.recipient_certificate_id,
    initiatorUsername: row.initiator_username,
    recipientUsername: row.recipient_username,
    initiatorEphemeralPublic: row.initiator_ephemeral_public,
    initiatorNonce: row.initiator_nonce,
    initiatorSignature: row.initiator_signature,
    initiatorCreatedAt: row.initiator_created_at,
    status: row.status,
    recipientEphemeralPublic: row.recipient_ephemeral_public,
    recipientNonce: row.recipient_nonce,
    recipientSignature: row.recipient_signature,
    acceptedAt: row.accepted_at,
    messageCount: row.message_count ?? 0,
    lastMessageAt: row.last_message_at ?? null,
    lastSequence: row.last_sequence ?? 0,
  };
}

/** Loads a session row with message statistics. */
function loadSession(id: string): SessionRow | undefined {
  return get<SessionRow>(
    `SELECT s.*,
            (SELECT COUNT(*) FROM secure_messages m WHERE m.session_id = s.id) AS message_count,
            (SELECT MAX(m.created_at) FROM secure_messages m WHERE m.session_id = s.id) AS last_message_at,
            (SELECT COALESCE(MAX(m.sequence), 0) FROM secure_messages m WHERE m.session_id = s.id) AS last_sequence
       FROM secure_sessions s
      WHERE s.id = ?`,
    [id]
  );
}

function assertParticipant(row: SessionRow, userId: string): void {
  if (row.initiator_id !== userId && row.recipient_id !== userId) {
    throw forbidden("You are not a participant of this secure session.");
  }
}

/** Rebuilds the canonical initiation transcript from stored server state. */
async function rebuildInitiation(row: SessionRow): Promise<ChannelInitiation> {
  const initiatorCert = getCertificateRow(row.initiator_certificate_id);
  const recipientCert = row.recipient_certificate_id ? getCertificateRow(row.recipient_certificate_id) : undefined;
  if (!initiatorCert || !recipientCert) throw notFound("Certificate for this session is missing.");
  return {
    protocol: "FramewrightSecureChannel/1",
    sessionId: row.id,
    initiator: {
      userId: row.initiator_id,
      username: row.initiator_username,
      certificateFingerprint: initiatorCert.fingerprint,
      certificatePem: await readCertificatePem(initiatorCert),
    },
    recipient: {
      userId: row.recipient_id,
      username: row.recipient_username,
      certificateFingerprint: recipientCert.fingerprint,
      certificatePem: await readCertificatePem(recipientCert),
    },
    initiatorEphemeralPublic: row.initiator_ephemeral_public,
    initiatorNonce: row.initiator_nonce,
    createdAt: new Date(row.initiator_created_at).toISOString(),
  };
}

/** Rebuilds the canonical acceptance transcript from stored server state. */
async function rebuildAcceptance(row: SessionRow): Promise<ChannelAcceptance> {
  const initiation = await rebuildInitiation(row);
  if (!row.recipient_ephemeral_public || !row.recipient_nonce || row.accepted_at == null) {
    throw conflict("This session has not been accepted yet.");
  }
  return {
    ...initiation,
    recipientEphemeralPublic: row.recipient_ephemeral_public,
    recipientNonce: row.recipient_nonce,
    acceptedAt: new Date(row.accepted_at).toISOString(),
  };
}

export interface CreateSessionInput {
  initiatorId: string;
  recipientId: string;
  sessionId: string;
  initiatorCertificateId: string;
  recipientCertificateId: string;
  ephemeralPublic: string;
  nonce: string;
  signature: string;
  /** ISO timestamp covered by the initiator's signature. */
  createdAt: string;
  ip?: string | null;
}

/** Step 1 — store a signed session proposal (after full server validation). */
export async function createSecureSession(input: CreateSessionInput): Promise<SecureSessionRecord> {
  if (input.initiatorId === input.recipientId) {
    throw badRequest("Choose a different recipient for the secure channel.");
  }

  const initiatorCert = getCertificateRow(input.initiatorCertificateId, input.initiatorId);
  const recipientCert = getCertificateRow(input.recipientCertificateId, input.recipientId);
  if (!initiatorCert) throw notFound("Your signing certificate was not found.");
  if (!recipientCert) throw notFound("Recipient signing certificate was not found.");

  const initiatorValidation = await validateCertificateRow(initiatorCert, {
    purpose: "signing",
    userId: input.initiatorId,
  });
  if (!initiatorValidation.valid) throw badRequest(`Your certificate is not usable: ${initiatorValidation.reason}`);
  const recipientValidation = await validateCertificateRow(recipientCert, {
    purpose: "signing",
    userId: input.initiatorId,
    requireTrusted: true,
  });
  if (!recipientValidation.valid) {
    throw badRequest(`Recipient certificate rejected: ${recipientValidation.reason}`);
  }

  const initiatorRow = get<{ username: string }>("SELECT username FROM users WHERE id = ?", [input.initiatorId]);
  const recipientRow = get<{ username: string }>("SELECT username FROM users WHERE id = ?", [input.recipientId]);
  if (!initiatorRow || !recipientRow) throw notFound("User not found.");

  const initiation: ChannelInitiation = {
    protocol: "FramewrightSecureChannel/1",
    sessionId: input.sessionId,
    initiator: {
      userId: input.initiatorId,
      username: initiatorRow.username,
      certificateFingerprint: initiatorCert.fingerprint,
      certificatePem: await readCertificatePem(initiatorCert),
    },
    recipient: {
      userId: input.recipientId,
      username: recipientRow.username,
      certificateFingerprint: recipientCert.fingerprint,
      certificatePem: await readCertificatePem(recipientCert),
    },
    initiatorEphemeralPublic: input.ephemeralPublic,
    initiatorNonce: input.nonce,
    createdAt: input.createdAt,
  };

  const signatureOk = await verifyChannelInitiation({
    initiation,
    signatureBase64: input.signature,
  });
  if (!signatureOk) {
    audit({
      userId: input.initiatorId,
      action: "channel.initiate",
      resourceType: "secure_session",
      resourceId: input.sessionId,
      result: "failure",
      details: "Initiation signature verification failed",
      ip: input.ip,
    });
    throw badRequest("The session proposal signature could not be verified with your certificate.");
  }

  if (get<{ id: string }>("SELECT id FROM secure_sessions WHERE id = ?", [input.sessionId])) {
    throw conflict("A session with that id already exists (possible replay).");
  }

  run(
    `INSERT INTO secure_sessions
       (id, initiator_id, recipient_id, initiator_certificate_id, recipient_certificate_id,
        initiator_username, recipient_username, initiator_ephemeral_public, initiator_nonce,
        initiator_signature, initiator_created_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    [
      input.sessionId,
      input.initiatorId,
      input.recipientId,
      initiatorCert.id,
      recipientCert.id,
      initiatorRow.username,
      recipientRow.username,
      input.ephemeralPublic,
      input.nonce,
      input.signature,
      Date.parse(input.createdAt),
    ]
  );

  audit({
    userId: input.initiatorId,
    action: "channel.initiate",
    resourceType: "secure_session",
    resourceId: input.sessionId,
    result: "success",
    details: `Ephemeral ECDH proposal created for ${recipientRow.username}`,
    ip: input.ip,
  });

  return toSessionRecord(loadSession(input.sessionId) as SessionRow);
}

export interface AcceptSessionInput {
  sessionId: string;
  recipientId: string;
  recipientCertificateId: string;
  ephemeralPublic: string;
  nonce: string;
  signature: string;
  /** ISO timestamp covered by the recipient's signature. */
  acceptedAt: string;
  ip?: string | null;
}

/** Step 2 — recipient accepts: one-time transition `pending → accepted`. */
export async function acceptSecureSession(input: AcceptSessionInput): Promise<SecureSessionRecord> {
  const row = loadSession(input.sessionId);
  if (!row) throw notFound("Session not found.");
  if (row.recipient_id !== input.recipientId) throw forbidden("You are not the recipient of this session.");
  if (row.status !== "pending") {
    throw conflict(`This session was already ${row.status}; acceptance is a one-time operation.`);
  }

  const recipientCert = getCertificateRow(input.recipientCertificateId, input.recipientId);
  if (!recipientCert) throw notFound("Your signing certificate was not found.");
  if (row.recipient_certificate_id && row.recipient_certificate_id !== recipientCert.id) {
    throw badRequest("You must accept with the certificate named in the proposal.");
  }
  const validation = await validateCertificateRow(recipientCert, {
    purpose: "signing",
    userId: input.recipientId,
  });
  if (!validation.valid) throw badRequest(`Your certificate is not usable: ${validation.reason}`);

  const initiation = await rebuildInitiation(row);

  // Re-verify the initiator's signature against current server state.
  const initiatorOk = await verifyChannelInitiation({
    initiation,
    signatureBase64: row.initiator_signature,
  });
  if (!initiatorOk) throw badRequest("The stored initiation signature is no longer valid.");

  // The acceptance transcript must be signed by the recipient's certificate.
  const acceptance: ChannelAcceptance = {
    ...initiation,
    recipientEphemeralPublic: input.ephemeralPublic,
    recipientNonce: input.nonce,
    acceptedAt: input.acceptedAt,
  };
  const recipientOk = await verifyTranscriptSignature(
    recipientCert.certificate_path ? await readCertificatePem(recipientCert) : "",
    transcripts.second(acceptance),
    input.signature
  );
  if (!recipientOk) {
    audit({
      userId: input.recipientId,
      action: "channel.accept",
      resourceType: "secure_session",
      resourceId: row.id,
      result: "failure",
      details: "Acceptance signature verification failed",
      ip: input.ip,
    });
    throw badRequest("The acceptance signature could not be verified with your certificate.");
  }

  const changes = run(
    `UPDATE secure_sessions
        SET status = 'accepted', recipient_certificate_id = ?, recipient_ephemeral_public = ?,
            recipient_nonce = ?, recipient_signature = ?, accepted_at = ?
      WHERE id = ? AND status = 'pending'`,
    [recipientCert.id, input.ephemeralPublic, input.nonce, input.signature, Date.parse(acceptance.acceptedAt), row.id]
  ).changes;

  if (changes !== 1) throw conflict("This session was accepted by another request already.");

  audit({
    userId: input.recipientId,
    action: "channel.accept",
    resourceType: "secure_session",
    resourceId: row.id,
    result: "success",
    details: "Session accepted; shared secret derived from ephemeral ECDH",
    ip: input.ip,
  });

  return toSessionRecord(loadSession(row.id) as SessionRow);
}

export interface FinalizeSessionInput {
  sessionId: string;
  initiatorId: string;
  ip?: string | null;
}

/** Step 3 — initiator confirms the acceptance: `accepted → active` (one-time). */
export async function finalizeSecureSession(input: FinalizeSessionInput): Promise<SecureSessionRecord> {
  const row = loadSession(input.sessionId);
  if (!row) throw notFound("Session not found.");
  if (row.initiator_id !== input.initiatorId) throw forbidden("Only the initiator can finalise this session.");
  if (row.status !== "accepted") {
    throw conflict(`Session is ${row.status}; finalisation requires status "accepted" exactly once.`);
  }

  // Verify the recipient's signature server-side before marking the session live.
  const acceptance = await rebuildAcceptance(row);
  const recipientCert = getCertificateRow(row.recipient_certificate_id as string);
  if (!recipientCert) throw notFound("Recipient certificate missing.");
  const ok = await verifyTranscriptSignature(
    await readCertificatePem(recipientCert),
    transcripts.second(acceptance),
    row.recipient_signature as string
  );
  if (!ok) throw badRequest("The recipient's acceptance signature could not be verified.");

  const changes = run("UPDATE secure_sessions SET status = 'active' WHERE id = ? AND status = 'accepted'", [
    row.id,
  ]).changes;
  if (changes !== 1) throw conflict("This session was already finalised.");

  audit({
    userId: input.initiatorId,
    action: "channel.finalize",
    resourceType: "secure_session",
    resourceId: row.id,
    result: "success",
    details: "Handshake complete; both parties hold the same forward-secret session key",
    ip: input.ip,
  });

  return toSessionRecord(loadSession(row.id) as SessionRow);
}

/** Declines a pending session (recipient only). */
export function declineSecureSession(sessionId: string, userId: string, ip?: string | null): SecureSessionRecord {
  const row = loadSession(sessionId);
  if (!row) throw notFound("Session not found.");
  if (row.recipient_id !== userId) throw forbidden("You are not the recipient of this session.");
  if (row.status !== "pending") throw conflict(`Session is already ${row.status}.`);
  run("UPDATE secure_sessions SET status = 'declined' WHERE id = ? AND status = 'pending'", [sessionId]);
  audit({ userId, action: "channel.decline", resourceType: "secure_session", resourceId: sessionId, result: "success", ip });
  return toSessionRecord(loadSession(sessionId) as SessionRow);
}

/** Lists every session the user participates in. */
export function listSecureSessions(userId: string): SecureSessionRecord[] {
  return all<SessionRow>(
    `SELECT s.*,
            (SELECT COUNT(*) FROM secure_messages m WHERE m.session_id = s.id) AS message_count,
            (SELECT MAX(m.created_at) FROM secure_messages m WHERE m.session_id = s.id) AS last_message_at,
            (SELECT COALESCE(MAX(m.sequence), 0) FROM secure_messages m WHERE m.session_id = s.id) AS last_sequence
       FROM secure_sessions s
      WHERE s.initiator_id = ? OR s.recipient_id = ?
      ORDER BY s.initiator_created_at DESC`,
    [userId, userId]
  ).map(toSessionRecord);
}

/** Loads one session the user participates in. */
export function getSecureSession(sessionId: string, userId: string): SecureSessionRecord {
  const row = loadSession(sessionId);
  if (!row) throw notFound("Session not found.");
  assertParticipant(row, userId);
  return toSessionRecord(row);
}

export interface PostMessageInput {
  sessionId: string;
  senderId: string;
  messageId: string;
  sequence: number;
  iv: string;
  ciphertext: string;
  ip?: string | null;
}

/** Stores one ciphertext message with strict sequence/message-id checks. */
export function postSecureMessage(input: PostMessageInput): SecureMessageRecord {
  const row = loadSession(input.sessionId);
  if (!row) throw notFound("Session not found.");
  if (row.initiator_id !== input.senderId && row.recipient_id !== input.senderId) {
    throw forbidden("You are not a participant of this session.");
  }
  if (row.status !== "active") {
    throw conflict(`Messages can only be exchanged in an active session (this one is ${row.status}).`);
  }

  const lastSequence = row.last_sequence ?? 0;
  if (!Number.isInteger(input.sequence) || input.sequence !== lastSequence + 1) {
    audit({
      userId: input.senderId,
      action: "channel.message",
      resourceType: "secure_session",
      resourceId: row.id,
      result: "failure",
      details: `Rejected sequence ${input.sequence}; expected ${lastSequence + 1}`,
      ip: input.ip,
    });
    throw conflict(`Message sequence must be exactly ${lastSequence + 1} (replay/out-of-order rejected).`);
  }

  const duplicate = get<{ id: string }>(
    "SELECT id FROM secure_messages WHERE session_id = ? AND id = ?",
    [row.id, input.messageId]
  );
  if (duplicate) throw conflict("That message id was already used in this session (replay rejected).");

  run(
    `INSERT INTO secure_messages (id, session_id, sender_id, sequence, iv, ciphertext, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [input.messageId, row.id, input.senderId, input.sequence, input.iv, input.ciphertext, Date.now()]
  );

  audit({
    userId: input.senderId,
    action: "channel.message",
    resourceType: "secure_session",
    resourceId: row.id,
    result: "success",
    details: `Ciphertext message #${input.sequence} relayed (server cannot read it)`,
    ip: input.ip,
  });

  return getSecureMessage(input.messageId, input.senderId);
}

function getSecureMessage(id: string, userId: string): SecureMessageRecord {
  const row = get<{
    id: string;
    session_id: string;
    sender_id: string;
    sequence: number;
    iv: string;
    ciphertext: string;
    created_at: number;
    username: string;
  }>(
    `SELECT m.*, u.username FROM secure_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`,
    [id]
  );
  if (!row) throw notFound("Message not found.");
  if (row.sender_id !== userId) {
    const session = loadSession(row.session_id);
    if (!session) throw notFound("Message not found.");
    assertParticipant(session, userId);
  }
  return {
    id: row.id,
    sessionId: row.session_id,
    senderId: row.sender_id,
    senderUsername: row.username,
    sequence: row.sequence,
    iv: row.iv,
    ciphertext: row.ciphertext,
    createdAt: row.created_at,
  };
}

/** Lists ciphertext messages of a session (participant only). */
export function listSecureMessages(sessionId: string, userId: string): SecureMessageRecord[] {
  const row = loadSession(sessionId);
  if (!row) throw notFound("Session not found.");
  assertParticipant(row, userId);
  return all<{
    id: string;
    session_id: string;
    sender_id: string;
    sequence: number;
    iv: string;
    ciphertext: string;
    created_at: number;
    username: string;
  }>(
    `SELECT m.*, u.username FROM secure_messages m JOIN users u ON u.id = m.sender_id
      WHERE m.session_id = ? ORDER BY m.sequence ASC`,
    [sessionId]
  ).map((message) => ({
    id: message.id,
    sessionId: message.session_id,
    senderId: message.sender_id,
    senderUsername: message.username,
    sequence: message.sequence,
    iv: message.iv,
    ciphertext: message.ciphertext,
    createdAt: message.created_at,
  }));
}

/** Closes a session (either participant). */
export function closeSecureSession(sessionId: string, userId: string, ip?: string | null): SecureSessionRecord {
  const row = loadSession(sessionId);
  if (!row) throw notFound("Session not found.");
  assertParticipant(row, userId);
  if (row.status === "closed") throw conflict("Session is already closed.");
  run("UPDATE secure_sessions SET status = 'closed' WHERE id = ?", [sessionId]);
  audit({ userId, action: "channel.close", resourceType: "secure_session", resourceId: sessionId, result: "success", ip });
  return toSessionRecord(loadSession(sessionId) as SessionRow);
}
