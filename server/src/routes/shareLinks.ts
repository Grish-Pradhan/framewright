import { Router } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { all, get, run } from "../db";
import { requireAuth } from "../middleware/auth";
import { badRequest, forbidden, notFound } from "../errors";
import { audit } from "../audit";
import fs from "node:fs";
import { openStorageStream } from "../storage";

export const shareLinksRouter = Router();
const now = () => Date.now();
const id = () => crypto.randomUUID();
const hash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

function canCreate(userId: string, resourceType: string, resourceId: string) {
  if (resourceType === "signed_video") {
    const row = get<any>(`SELECT id, user_id FROM signed_videos WHERE id=?`, [resourceId]);
    if (!row) throw notFound("Resource not found.");
    if (row.user_id !== userId) throw forbidden("Only the owner can create a share link.");
    return row;
  }
  if (resourceType === "encrypted_video") {
    const row = get<any>(`SELECT id, sender_id, recipient_id FROM encrypted_videos WHERE id=?`, [resourceId]);
    if (!row) throw notFound("Resource not found.");
    if (row.sender_id !== userId && row.recipient_id !== userId) throw forbidden("No access to this resource.");
    return row;
  }
  throw badRequest("Unsupported resource type.");
}

shareLinksRouter.post("/", requireAuth, (req, res, next) => {
  try {
    const body = z.object({
      resourceType: z.enum(["signed_video","encrypted_video"]),
      resourceId: z.string().min(1),
      permission: z.enum(["view","download","verify"]).default("download"),
      expiresInHours: z.number().int().min(1).max(24*30).default(24),
    }).parse(req.body);
    canCreate(req.user!.id, body.resourceType, body.resourceId);
    const token = crypto.randomBytes(24).toString("base64url");
    const recId = id();
    const expiresAt = now() + body.expiresInHours * 3600_000;
    run(`INSERT INTO share_links (id,resource_type,resource_id,created_by,token_hash,permission,expires_at,revoked_at,created_at)
         VALUES (?,?,?,?,?,?,?,?,?)`, [recId, body.resourceType, body.resourceId, req.user!.id, hash(token), body.permission, expiresAt, null, now()]);
    audit({ userId: req.user!.id, action: "share_link.create", resourceType: body.resourceType, resourceId: body.resourceId, result: "success" });
    const base = `${req.protocol}://${req.get("host")}`;
    res.status(201).json({ shareLink: { id: recId, resourceType: body.resourceType, resourceId: body.resourceId, permission: body.permission, expiresAt, createdAt: now(), url: `${base}/api/share-links/${token}/download` }, token });
  } catch (e) { next(e); }
});

shareLinksRouter.get("/mine", requireAuth, (req, res, next) => {
  try {
    const rows = all<any>(`SELECT id,resource_type,resource_id,permission,expires_at,revoked_at,created_at FROM share_links WHERE created_by=? ORDER BY created_at DESC LIMIT 100`, [req.user!.id]);
    res.json({ shareLinks: rows.map(r => ({ id:r.id, resourceType:r.resource_type, resourceId:r.resource_id, permission:r.permission, expiresAt:r.expires_at, revokedAt:r.revoked_at, createdAt:r.created_at })) });
  } catch (e) { next(e); }
});

shareLinksRouter.delete("/:id", requireAuth, (req, res, next) => {
  try {
    const row = get<any>(`SELECT * FROM share_links WHERE id=?`, [req.params.id]);
    if (!row) throw notFound("Share link not found.");
    if (row.created_by !== req.user!.id) throw forbidden("Not allowed.");
    run(`UPDATE share_links SET revoked_at=? WHERE id=?`, [now(), row.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

function loadByToken(token: string) {
  const row = get<any>(`SELECT * FROM share_links WHERE token_hash=?`, [hash(token)]);
  if (!row) throw notFound("Share link not found.");
  if (row.revoked_at) throw forbidden("Share link revoked.");
  if (row.expires_at < now()) throw forbidden("Share link expired.");
  return row;
}

shareLinksRouter.get("/:token", (req, res, next) => {
  try {
    const row = loadByToken(req.params.token);
    res.json({ shareLink: { resourceType: row.resource_type, resourceId: row.resource_id, permission: row.permission, expiresAt: row.expires_at } });
  } catch (e) { next(e); }
});

shareLinksRouter.get("/:token/download", (req, res, next) => {
  try {
    const row = loadByToken(req.params.token);
    if (!["download","verify","view"].includes(row.permission)) throw forbidden("Not allowed.");
    if (row.resource_type === "signed_video") {
      const r = get<any>(`SELECT * FROM signed_videos WHERE id=?`, [row.resource_id]);
      if (!r) throw notFound("Resource not found.");
      const kind = req.query.kind === "video" ? "video" : "signature";
      const relative = kind === "video" ? r.video_path : r.signature_path;
      const name = kind === "video" ? r.original_filename : `${r.original_filename}.fwsig`;
      try {
        const stream = openStorageStream(relative);
        res.setHeader("Content-Type", kind === "video" ? "application/octet-stream" : "application/json");
        res.setHeader("Content-Disposition", `attachment; filename="${String(name).replace(/"/g,'') }"`);
        stream.pipe(res);
      } catch {
        throw notFound("File missing.");
      }
      return;
    }
    if (row.resource_type === "encrypted_video") {
      const r = get<any>(`SELECT * FROM encrypted_videos WHERE id=?`, [row.resource_id]);
      if (!r) throw notFound("Resource not found.");
      try {
        const stream = openStorageStream(r.package_path);
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Disposition", `attachment; filename="${r.package_id}.fwenc"`);
        stream.pipe(res);
      } catch {
        throw notFound("File missing.");
      }
      return;
    }
    throw badRequest("Unsupported resource.");
  } catch (e) { next(e); }
});