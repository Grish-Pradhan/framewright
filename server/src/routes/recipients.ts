/**
 * Recipient / identity discovery routes.
 *
 * The encryption and secure-channel UIs obtain public keys *only* from these
 * endpoints, which already apply full certificate validation (chain to the
 * local CA, expiry, revocation, purpose, owner binding).  The client repeats
 * the chain check locally with the CA certificate before encrypting, so a
 * tampered API response still cannot substitute an attacker's key.
 */

import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import {
  getTrustAnchors,
  listRecipients,
  listSigningIdentities,
  validatePemForUser,
} from "../services/identities";
import { z } from "zod";
import { LOCAL_CA_DISCLAIMER } from "../../../shared/constants";

export const recipientsRouter = Router();
recipientsRouter.use(requireAuth);

/** `GET /api/recipients` — users with valid encryption certificates. */
recipientsRouter.get("/", async (req, res, next) => {
  try {
    const recipients = await listRecipients(req.user!.id);
    res.json({ recipients, disclaimer: LOCAL_CA_DISCLAIMER });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/recipients/signing` — users with valid signing certificates. */
recipientsRouter.get("/signing", async (req, res, next) => {
  try {
    const identities = await listSigningIdentities(req.user!.id);
    res.json({ identities, disclaimer: LOCAL_CA_DISCLAIMER });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/recipients/ca` — the trust anchor (CA certificate + fingerprint). */
recipientsRouter.get("/ca", async (_req, res, next) => {
  try {
    const anchors = await getTrustAnchors();
    res.json({ ...anchors, disclaimer: LOCAL_CA_DISCLAIMER });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/recipients/validate` — validate a PEM as the current user. */
recipientsRouter.post("/validate", async (req, res, next) => {
  try {
    const parsed = z
      .object({
        pem: z.string().min(60).max(32 * 1024),
        purpose: z.enum(["signing", "encryption"]).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const validation = await validatePemForUser(req.user!.id, parsed.data.pem, parsed.data.purpose);
    res.json({ validation });
  } catch (error) {
    next(error);
  }
});
