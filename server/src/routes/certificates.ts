/**
 * Certificate Manager routes: local CA information, issuance, import,
 * validation, trust list and revocation.
 */

import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { getCaInfo } from "../certificates/ca";
import {
  getCertificateRow,
  importCertificate,
  issueUserCertificate,
  listCertificates,
  listRevocations,
  readCertificatePem,
  refreshExpiredCertificates,
  revokeCertificate,
  toCertificateRecord,
  type CertificateRow,
} from "../certificates/issue";
import { validateCertificatePem, validateCertificateRow } from "../certificates/validate";
import { listTrustedCertificates, trustCertificate, untrustCertificate } from "../services/identities";
import { LOCAL_CA_DISCLAIMER } from "../../../shared/constants";
import type { CertificateDetails, CertificateValidationResult, RevocationRecord } from "../../../shared/types";

export const certificatesRouter = Router();
certificatesRouter.use(requireAuth);

const issueSchema = z.object({
  keyPairId: z.string().min(1),
  purpose: z.enum(["signing", "encryption"]),
  validDays: z.number().int().min(1).max(3650).optional(),
});

const importSchema = z.object({
  pem: z.string().min(60).max(32 * 1024),
  label: z.string().max(80).optional(),
});

const revokeSchema = z.object({
  reason: z.string().trim().min(1, "Give a reason for revocation.").max(200),
});

const validateSchema = z.object({
  pem: z.string().min(60).max(32 * 1024),
  purpose: z.enum(["signing", "encryption"]).optional(),
});

function details(row: CertificateRow, pem: string, publicKey: string): CertificateDetails {
  return { ...toCertificateRecord(row), certificatePem: pem, publicKey };
}

async function loadDetails(row: CertificateRow): Promise<CertificateDetails> {
  const pem = await readCertificatePem(row);
  let publicKey = "";
  if (row.key_pair_id) {
    const { get } = await import("../db");
    publicKey =
      get<{ public_key: string }>("SELECT public_key FROM key_pairs WHERE id = ?", [row.key_pair_id])
        ?.public_key ?? "";
  }
  return details(row, pem, publicKey);
}

/** `GET /api/certificates` — list the caller's certificates with live status. */
certificatesRouter.get("/", async (req, res, next) => {
  try {
    refreshExpiredCertificates();
    const rows = listCertificates(req.user!.id);
    const certificates: CertificateDetails[] = [];
    for (const row of rows) certificates.push(await loadDetails(row));
    res.json({ certificates });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/certificates/ca` — public CA description + disclaimer. */
certificatesRouter.get("/ca", async (_req, res, next) => {
  try {
    const ca = await getCaInfo();
    res.json({ ca, disclaimer: LOCAL_CA_DISCLAIMER });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/certificates/revocations` — local revocation registry. */
certificatesRouter.get("/revocations", (_req, res, next) => {
  try {
    const revocations: RevocationRecord[] = listRevocations().map((row) => ({
      id: row.id,
      certificateId: row.certificate_id,
      reason: row.reason,
      revokedAt: row.revoked_at,
      subject: row.subject,
      serialNumber: row.serial_number,
    }));
    res.json({ revocations });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/certificates/trusted` — explicit trust anchors of this user. */
certificatesRouter.get("/trusted", (req, res, next) => {
  try {
    res.json({ trusted: listTrustedCertificates(req.user!.id) });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/certificates/validate` — validate an arbitrary PEM. */
certificatesRouter.post("/validate", async (req, res, next) => {
  try {
    const parsed = validateSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const result: CertificateValidationResult = await validateCertificatePem(parsed.data.pem, {
      userId: req.user!.id,
      purpose: parsed.data.purpose,
      requireTrusted: true,
    });
    res.json({ validation: result, disclaimer: LOCAL_CA_DISCLAIMER });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/certificates/trust` — explicitly trust an imported certificate. */
certificatesRouter.post("/trusted", (req, res, next) => {
  try {
    const parsed = z.object({ certificateId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    trustCertificate(req.user!.id, parsed.data.certificateId, req.clientIp);
    res.status(201).json({ trusted: listTrustedCertificates(req.user!.id) });
  } catch (error) {
    next(error);
  }
});

/** `DELETE /api/certificates/trusted/:certificateId` — remove trust. */
certificatesRouter.delete("/trusted/:certificateId", (req, res, next) => {
  try {
    untrustCertificate(req.user!.id, req.params.certificateId, req.clientIp);
    res.json({ trusted: listTrustedCertificates(req.user!.id) });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/certificates` — issue a CA-signed certificate for one of my keys. */
certificatesRouter.post("/", async (req, res, next) => {
  try {
    const parsed = issueSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const issued = await issueUserCertificate({
      userId: req.user!.id,
      username: req.user!.username,
      email: req.user!.email,
      keyPairId: parsed.data.keyPairId,
      purpose: parsed.data.purpose,
      validDays: parsed.data.validDays,
      ip: req.clientIp,
    });
    res.status(201).json({ certificate: issued.record, certificatePem: issued.certificatePem });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/certificates/import` — import an external/self-signed cert. */
certificatesRouter.post("/import", async (req, res, next) => {
  try {
    const parsed = importSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const imported = await importCertificate({
      userId: req.user!.id,
      pem: parsed.data.pem,
      label: parsed.data.label,
      ip: req.clientIp,
    });
    res.status(201).json({ certificate: imported.record, certificatePem: imported.certificatePem });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/certificates/:id` — one certificate with PEM and validation. */
certificatesRouter.get("/:id", async (req, res, next) => {
  try {
    const row = getCertificateRow(req.params.id, req.user!.id);
    if (!row) {
      res.status(404).json({ error: { code: "not_found", message: "Certificate not found." } });
      return;
    }
    const detailsRecord = await loadDetails(row);
    const validation = await validateCertificateRow(row, { userId: req.user!.id });
    res.json({ certificate: detailsRecord, validation, disclaimer: LOCAL_CA_DISCLAIMER });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/certificates/:id/pem` — download the PEM. */
certificatesRouter.get("/:id/pem", async (req, res, next) => {
  try {
    const row = getCertificateRow(req.params.id, req.user!.id);
    if (!row) {
      res.status(404).json({ error: { code: "not_found", message: "Certificate not found." } });
      return;
    }
    const pem = await readCertificatePem(row);
    res.setHeader("Content-Type", "application/x-pem-file");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${row.purpose}-${row.fingerprint.slice(0, 12)}.pem"`
    );
    res.send(pem);
  } catch (error) {
    next(error);
  }
});

/** `POST /api/certificates/:id/revoke` — revoke one of my certificates. */
certificatesRouter.post("/:id/revoke", (req, res, next) => {
  try {
    const parsed = revokeSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const row = revokeCertificate({
      certificateId: req.params.id,
      userId: req.user!.id,
      reason: parsed.data.reason,
      ip: req.clientIp,
    });
    res.json({ certificate: toCertificateRecord(row) });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/certificates/:id/validate` — re-validate a stored certificate. */
certificatesRouter.post("/:id/validate", async (req, res, next) => {
  try {
    const row = getCertificateRow(req.params.id, req.user!.id);
    if (!row) {
      res.status(404).json({ error: { code: "not_found", message: "Certificate not found." } });
      return;
    }
    const validation = await validateCertificateRow(row, { userId: req.user!.id });
    res.json({ validation });
  } catch (error) {
    next(error);
  }
});
