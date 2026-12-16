import { Router } from "express";
import crypto from "node:crypto";
import { all, get, run, transaction } from "../db";
import { requireAuth } from "../middleware/auth";
import { badRequest, forbidden, notFound } from "../errors";
import { audit } from "../audit";

export const invitationsRouter = Router();
invitationsRouter.use(requireAuth);

const now = () => Date.now();
const id = () => crypto.randomUUID();
function teamAudit(teamId: string | null, actorId: string | undefined, action: string, resourceId?: string, metadata?: unknown) {
  run(`INSERT INTO team_audit_logs (id, team_id, actor_id, action, resource_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`, [id(), teamId, actorId ?? null, action, resourceId ?? null, metadata ? JSON.stringify(metadata) : null, now()]);
}

invitationsRouter.get("/", (req, res, next) => {
  try {
    const rows = all<any>(`SELECT i.*, t.name as team_name, u.username as invited_username, b.username as invited_by_username
      FROM team_invitations i JOIN teams t ON t.id=i.team_id JOIN users u ON u.id=i.invited_user_id JOIN users b ON b.id=i.invited_by
      WHERE i.invited_user_id=? ORDER BY i.created_at DESC`, [req.user!.id]);
    res.json({ invitations: rows.map(r => ({ id:r.id, teamId:r.team_id, teamName:r.team_name, invitedUserId:r.invited_user_id, invitedUsername:r.invited_username, invitedBy:r.invited_by, invitedByUsername:r.invited_by_username, status:r.status, expiresAt:r.expires_at, createdAt:r.created_at, respondedAt:r.responded_at ?? null })) });
  } catch (e) { next(e); }
});

function loadInvite(invitationId: string) {
  const inv = get<any>(`SELECT * FROM team_invitations WHERE id=?`, [invitationId]);
  if (!inv) throw notFound("Invitation not found.");
  return inv;
}

invitationsRouter.post("/:invitationId/accept", (req, res, next) => {
  try {
    const inv = loadInvite(req.params.invitationId);
    if (inv.invited_user_id !== req.user!.id) throw forbidden("Not your invitation.");
    if (inv.status !== "pending") throw badRequest("Invitation is no longer pending.");
    if (inv.expires_at < now()) { run(`UPDATE team_invitations SET status='expired' WHERE id=?`, [inv.id]); throw badRequest("Invitation expired."); }
    transaction(() => {
      run(`UPDATE team_invitations SET status='accepted', responded_at=? WHERE id=?`, [now(), inv.id]);
      const existing = get<any>(`SELECT id,status FROM team_members WHERE team_id=? AND user_id=?`, [inv.team_id, req.user!.id]);
      if (existing) run(`UPDATE team_members SET status='active', role=CASE WHEN role='owner' THEN 'owner' ELSE 'viewer' END WHERE id=?`, [existing.id]);
      else run(`INSERT INTO team_members (id,team_id,user_id,role,status,joined_at) VALUES (?,?,?,?, 'active', ?)`, [id(), inv.team_id, req.user!.id, "viewer", now()]);
    });
    teamAudit(inv.team_id, req.user!.id, "team.invitation_accepted", inv.id);
    audit({ userId: req.user!.id, action: "team.invite.accept", resourceType: "team_invitation", resourceId: inv.id, result: "success" });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

invitationsRouter.post("/:invitationId/reject", (req, res, next) => {
  try {
    const inv = loadInvite(req.params.invitationId);
    if (inv.invited_user_id !== req.user!.id) throw forbidden("Not your invitation.");
    if (inv.status !== "pending") throw badRequest("Invitation is no longer pending.");
    run(`UPDATE team_invitations SET status='rejected', responded_at=? WHERE id=?`, [now(), inv.id]);
    teamAudit(inv.team_id, req.user!.id, "team.invitation_rejected", inv.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

invitationsRouter.delete("/:invitationId", (req, res, next) => {
  try {
    const inv = loadInvite(req.params.invitationId);
    // inviter or team owner/admin can cancel
    const member = get<any>(`SELECT role,status FROM team_members WHERE team_id=? AND user_id=?`, [inv.team_id, req.user!.id]);
    const isInviter = inv.invited_by === req.user!.id;
    const canManage = member && member.status === "active" && ["owner","admin"].includes(member.role);
    if (!isInviter && !canManage) throw forbidden("No permission to cancel invitation.");
    if (inv.status !== "pending") throw badRequest("Invitation is no longer pending.");
    run(`UPDATE team_invitations SET status='cancelled', responded_at=? WHERE id=?`, [now(), inv.id]);
    teamAudit(inv.team_id, req.user!.id, "team.invitation_cancelled", inv.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});