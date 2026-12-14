/**
 * Secure-channel routes (authenticated ephemeral ECDH, forward-secret).
 *
 * The browser performs the actual key agreement with Web Crypto; this router
 * only relays signed transcripts, enforces one-time state transitions and
 * stores ciphertext.
 */

import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { badRequest } from "../errors";
import {
  acceptSecureSession,
  closeSecureSession,
  createSecureSession,
  declineSecureSession,
  finalizeSecureSession,
  getSecureSession,
  listSecureMessages,
  listSecureSessions,
  postSecureMessage,
} from "../services/channels";

export const channelsRouter = Router();
channelsRouter.use(requireAuth);

const initiateSchema = z.object({
  sessionId: z.string().min(8).max(64),
  recipientId: z.string().min(1),
  initiatorCertificateId: z.string().min(1),
  recipientCertificateId: z.string().min(1),
  ephemeralPublic: z.string().min(32).max(4096),
  nonce: z.string().min(8).max(256),
  signature: z.string().min(32).max(8192),
  createdAt: z.string().datetime({ offset: true }),
});

const acceptSchema = z.object({
  recipientCertificateId: z.string().min(1),
  ephemeralPublic: z.string().min(32).max(4096),
  nonce: z.string().min(8).max(256),
  signature: z.string().min(32).max(8192),
  acceptedAt: z.string().datetime({ offset: true }),
});

const messageSchema = z.object({
  messageId: z.string().min(8).max(64),
  sequence: z.number().int().min(1),
  iv: z.string().min(16).max(512),
  ciphertext: z.string().min(8).max(512 * 1024),
});

/** `GET /api/channels` — sessions I participate in. */
channelsRouter.get("/", (req, res, next) => {
  try {
    res.json({ sessions: listSecureSessions(req.user!.id) });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/channels` — store a signed session proposal. */
channelsRouter.post("/", async (req, res, next) => {
  try {
    const parsed = initiateSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const session = await createSecureSession({
      initiatorId: req.user!.id,
      sessionId: parsed.data.sessionId,
      recipientId: parsed.data.recipientId,
      initiatorCertificateId: parsed.data.initiatorCertificateId,
      recipientCertificateId: parsed.data.recipientCertificateId,
      ephemeralPublic: parsed.data.ephemeralPublic,
      nonce: parsed.data.nonce,
      signature: parsed.data.signature,
      createdAt: parsed.data.createdAt,
      ip: req.clientIp,
    });
    res.status(201).json({ session });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/channels/:id` — session detail (participant only). */
channelsRouter.get("/:id", (req, res, next) => {
  try {
    res.json({ session: getSecureSession(req.params.id, req.user!.id) });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/channels/:id/accept` — one-time `pending → accepted`. */
channelsRouter.post("/:id/accept", async (req, res, next) => {
  try {
    const parsed = acceptSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const session = await acceptSecureSession({
      sessionId: req.params.id,
      recipientId: req.user!.id,
      recipientCertificateId: parsed.data.recipientCertificateId,
      ephemeralPublic: parsed.data.ephemeralPublic,
      nonce: parsed.data.nonce,
      signature: parsed.data.signature,
      acceptedAt: parsed.data.acceptedAt,
      ip: req.clientIp,
    });
    res.json({ session });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/channels/:id/finalize` — one-time `accepted → active`. */
channelsRouter.post("/:id/finalize", async (req, res, next) => {
  try {
    const session = await finalizeSecureSession({
      sessionId: req.params.id,
      initiatorId: req.user!.id,
      ip: req.clientIp,
    });
    res.json({ session });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/channels/:id/decline` — recipient declines a proposal. */
channelsRouter.post("/:id/decline", (req, res, next) => {
  try {
    res.json({ session: declineSecureSession(req.params.id, req.user!.id, req.clientIp) });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/channels/:id/close` — either participant closes the session. */
channelsRouter.post("/:id/close", (req, res, next) => {
  try {
    res.json({ session: closeSecureSession(req.params.id, req.user!.id, req.clientIp) });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/channels/:id/messages` — ciphertext messages (participant only). */
channelsRouter.get("/:id/messages", (req, res, next) => {
  try {
    res.json({ messages: listSecureMessages(req.params.id, req.user!.id) });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/channels/:id/messages` — post one sealed message. */
channelsRouter.post("/:id/messages", (req, res, next) => {
  try {
    const parsed = messageSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    if (req.params.id.length < 8) throw badRequest("Session id is malformed.");
    const message = postSecureMessage({
      sessionId: req.params.id,
      senderId: req.user!.id,
      messageId: parsed.data.messageId,
      sequence: parsed.data.sequence,
      iv: parsed.data.iv,
      ciphertext: parsed.data.ciphertext,
      ip: req.clientIp,
    });
    res.status(201).json({ message });
  } catch (error) {
    next(error);
  }
});
