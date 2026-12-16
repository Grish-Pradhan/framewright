import { Router } from "express";
import { z } from "zod";
import crypto from "node:crypto";
import { all, get, run } from "../db";
import { requireAuth } from "../middleware/auth";
import { badRequest, forbidden, notFound } from "../errors";
import { audit } from "../audit";
import { resourceExists } from "../permissions";
import type { ResourceType } from "../../../shared/types";

export const resourcePermissionsRouter = Router();
resourcePermissionsRouter.use(requireAuth);
const now = () => Date.now();
const id = () => crypto.randomUUID();

function isOwner(userId: string, resourceType: ResourceType, resourceId: string) {
  if (resourceType === "signed_video") return !!get(`SELECT id FROM signed_videos WHERE id=? AND user_id=?`, [resourceId, userId]);
  if (resourceType === "encrypted_video") return !!get(`SELECT id FROM encrypted_videos WHERE id=? AND (sender_id=? OR recipient_id=?)`, [resourceId, userId, userId]);
  if (resourceType === "project") return !!get(`SELECT id FROM projects WHERE id=? AND user_id=?`, [resourceId, userId]);
  return false;
}

resourcePermissionsRouter.get("/:resourceType/:resourceId/permissions", (req, res, next) => {
  try {
    const resourceType = req.params.resourceType as ResourceType;
    const resourceId = req.params.resourceId;
    if (!resourceExists(resourceType, resourceId)) throw notFound("Resource not found.");
    if (!isOwner(req.user!.id, resourceType, resourceId)) throw forbidden("Only owner can view permissions.");
    const rows = all<any>(`SELECT p.*, u.username FROM file_permissions p JOIN users u ON u.id=p.user_id WHERE p.resource_type=? AND p.resource_id=? ORDER BY p.created_at DESC`, [resourceType, resourceId]);
    res.json({ permissions: rows.map(r => ({ id:r.id, resourceType:r.resource_type, resourceId:r.resource_id, userId:r.user_id, username:r.username, teamId:r.team_id, permissionType:r.permission_type, grantedBy:r.granted_by, createdAt:r.created_at })) });
  } catch (e) { next(e); }
});

resourcePermissionsRouter.post("/:resourceType/:resourceId/permissions", (req, res, next) => {
  try {
    const resourceType = req.params.resourceType as ResourceType;
    const resourceId = req.params.resourceId;
    if (!resourceExists(resourceType, resourceId)) throw notFound("Resource not found.");
    if (!isOwner(req.user!.id, resourceType, resourceId)) throw forbidden("Only owner can grant permissions.");
    const body = z.object({ username: z.string().trim().min(1), permissionType: z.enum(["view","download","verify","edit"]) }).parse(req.body);
    const user = get<any>(`SELECT id, username FROM users WHERE username=?`, [body.username]);
    if (!user) throw notFound("User not found.");
    const existing = get<any>(`SELECT id FROM file_permissions WHERE resource_type=? AND resource_id=? AND user_id=? AND permission_type=?`, [resourceType, resourceId, user.id, body.permissionType]);
    if (existing) throw badRequest("Permission already exists.");
    const pid = id();
    run(`INSERT INTO file_permissions (id,resource_type,resource_id,user_id,team_id,permission_type,granted_by,created_at) VALUES (?,?,?,?,?,?,?,?)`,
      [pid, resourceType, resourceId, user.id, null, body.permissionType, req.user!.id, now()]);
    audit({ userId: req.user!.id, action: "permission.grant", resourceType, resourceId, result: "success", details: JSON.stringify({ to: user.username, permission: body.permissionType }) });
    res.status(201).json({ ok: true, id: pid });
  } catch (e) { next(e); }
});

resourcePermissionsRouter.delete("/:resourceType/:resourceId/permissions/:permissionId", (req, res, next) => {
  try {
    const resourceType = req.params.resourceType as ResourceType;
    const resourceId = req.params.resourceId;
    if (!isOwner(req.user!.id, resourceType, resourceId)) throw forbidden("Only owner can revoke permissions.");
    run(`DELETE FROM file_permissions WHERE id=? AND resource_type=? AND resource_id=?`, [req.params.permissionId, resourceType, resourceId]);
    audit({ userId: req.user!.id, action: "permission.revoke", resourceType, resourceId, result: "success" });
    res.json({ ok: true });
  } catch (e) { next(e); }
});