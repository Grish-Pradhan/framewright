import { Router } from "express";
import { z } from "zod";
import crypto from "node:crypto";
import { all, get, run, transaction } from "../db";
import { requireAuth } from "../middleware/auth";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { audit } from "../audit";
import type { TeamInvitationRecord, TeamMemberRecord, TeamRecord } from "../../../shared/types";

export const teamsRouter = Router();
teamsRouter.use(requireAuth);

const id = () => crypto.randomUUID();
const now = () => Date.now();

function teamAudit(teamId: string | null, actorId: string | undefined, action: string, resourceId?: string, metadata?: unknown) {
  run(`INSERT INTO team_audit_logs (id, team_id, actor_id, action, resource_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id(), teamId, actorId ?? null, action, resourceId ?? null, metadata ? JSON.stringify(metadata) : null, now()]);
}

function getMembership(teamId: string, userId: string) {
  return get<{ role: string; status: string }>(
    `SELECT role, status FROM team_members WHERE team_id = ? AND user_id = ?`, [teamId, userId]);
}
function requireMember(teamId: string, userId: string) {
  const m = getMembership(teamId, userId);
  if (!m || m.status !== "active") throw forbidden("You are not a member of this team.");
  return m;
}
function requireRole(teamId: string, userId: string, roles: string[]) {
  const m = requireMember(teamId, userId);
  if (!roles.includes(m.role)) throw forbidden("You do not have permission for this action.");
  return m;
}

function mapTeam(row: any): TeamRecord {
  return { id: row.id, name: row.name, description: row.description ?? "", logoPath: row.logo_path ?? null,
    ownerId: row.owner_id, createdAt: row.created_at, updatedAt: row.updated_at, role: row.role };
}

teamsRouter.post("/", (req, res, next) => {
  try {
    const body = z.object({
      name: z.string().trim().min(2).max(80),
      description: z.string().trim().max(500).optional().default(""),
    }).parse(req.body);
    const teamId = id();
    const ts = now();
    transaction(() => {
      run(`INSERT INTO teams (id,name,description,logo_path,owner_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`,
        [teamId, body.name, body.description, null, req.user!.id, ts, ts]);
      run(`INSERT INTO team_members (id,team_id,user_id,role,status,joined_at) VALUES (?,?,?,?, 'active', ?)`,
        [id(), teamId, req.user!.id, "owner", ts]);
    });
    teamAudit(teamId, req.user!.id, "team.created", teamId, { name: body.name });
    audit({ userId: req.user!.id, action: "team.create", resourceType: "team", resourceId: teamId, result: "success" });
    const team = get<any>(`SELECT t.*, 'owner' as role FROM teams t WHERE t.id=?`, [teamId]);
    res.status(201).json({ team: mapTeam(team) });
  } catch (e) { next(e); }
});

teamsRouter.get("/", (req, res, next) => {
  try {
    const rows = all<any>(`SELECT t.*, m.role FROM teams t
      JOIN team_members m ON m.team_id=t.id AND m.user_id=? AND m.status='active'
      ORDER BY t.updated_at DESC`, [req.user!.id]);
    res.json({ teams: rows.map(mapTeam) });
  } catch (e) { next(e); }
});

teamsRouter.get("/:teamId", (req, res, next) => {
  try {
    const m = requireMember(req.params.teamId, req.user!.id);
    const row = get<any>(`SELECT * FROM teams WHERE id=?`, [req.params.teamId]);
    if (!row) throw notFound("Team not found.");
    res.json({ team: mapTeam({ ...row, role: m.role }) });
  } catch (e) { next(e); }
});

teamsRouter.patch("/:teamId", (req, res, next) => {
  try {
    requireRole(req.params.teamId, req.user!.id, ["owner", "admin"]);
    const body = z.object({ name: z.string().trim().min(2).max(80).optional(), description: z.string().trim().max(500).optional() }).parse(req.body);
    const team = get<any>(`SELECT * FROM teams WHERE id=?`, [req.params.teamId]);
    if (!team) throw notFound("Team not found.");
    run(`UPDATE teams SET name=?, description=?, updated_at=? WHERE id=?`,
      [body.name ?? team.name, body.description ?? team.description, now(), req.params.teamId]);
    teamAudit(req.params.teamId, req.user!.id, "team.updated", req.params.teamId, body);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

teamsRouter.delete("/:teamId", (req, res, next) => {
  try {
    requireRole(req.params.teamId, req.user!.id, ["owner"]);
    run(`DELETE FROM teams WHERE id=?`, [req.params.teamId]);
    teamAudit(req.params.teamId, req.user!.id, "team.deleted", req.params.teamId);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

teamsRouter.get("/:teamId/members", (req, res, next) => {
  try {
    requireMember(req.params.teamId, req.user!.id);
    const rows = all<any>(`SELECT m.id,m.team_id,m.user_id,u.username,u.email,m.role,m.status,m.joined_at
      FROM team_members m JOIN users u ON u.id=m.user_id WHERE m.team_id=? AND m.status='active' ORDER BY m.joined_at ASC`, [req.params.teamId]);
    const members: TeamMemberRecord[] = rows.map(r => ({ id:r.id, teamId:r.team_id, userId:r.user_id, username:r.username, email:r.email, role:r.role, status:r.status, joinedAt:r.joined_at }));
    res.json({ members });
  } catch (e) { next(e); }
});

teamsRouter.patch("/:teamId/members/:userId", (req, res, next) => {
  try {
    const actor = requireRole(req.params.teamId, req.user!.id, ["owner"]);
    const body = z.object({ role: z.enum(["admin","editor","viewer","owner"]) }).parse(req.body);
    if (body.role === "owner") {
      // transfer ownership
      const target = requireMember(req.params.teamId, req.params.userId);
      if (target.status !== "active") throw badRequest("Target is not an active member.");
      transaction(() => {
        run(`UPDATE team_members SET role='owner' WHERE team_id=? AND user_id=?`, [req.params.teamId, req.params.userId]);
        run(`UPDATE team_members SET role='admin' WHERE team_id=? AND user_id=?`, [req.params.teamId, req.user!.id]);
        run(`UPDATE teams SET owner_id=?, updated_at=? WHERE id=?`, [req.params.userId, now(), req.params.teamId]);
      });
      teamAudit(req.params.teamId, req.user!.id, "team.ownership_transferred", req.params.userId);
      res.json({ ok: true }); return;
    }
    const target = get<any>(`SELECT role,status FROM team_members WHERE team_id=? AND user_id=?`, [req.params.teamId, req.params.userId]);
    if (!target || target.status !== "active") throw notFound("Member not found.");
    if (target.role === "owner") throw forbidden("Cannot change owner role directly.");
    run(`UPDATE team_members SET role=? WHERE team_id=? AND user_id=?`, [body.role, req.params.teamId, req.params.userId]);
    teamAudit(req.params.teamId, req.user!.id, "team.role_changed", req.params.userId, { role: body.role });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

teamsRouter.delete("/:teamId/members/:userId", (req, res, next) => {
  try {
    const actor = requireMember(req.params.teamId, req.user!.id);
    const targetId = req.params.userId;
    const self = targetId === req.user!.id;
    if (!self) {
      if (!["owner","admin"].includes(actor.role)) throw forbidden("Insufficient permission.");
      const target = get<any>(`SELECT role,status FROM team_members WHERE team_id=? AND user_id=?`, [req.params.teamId, targetId]);
      if (!target || target.status !== "active") throw notFound("Member not found.");
      if (target.role === "owner") throw forbidden("Owner cannot be removed.");
      if (actor.role === "admin" && target.role === "admin") throw forbidden("Admin cannot remove another admin.");
    } else {
      const me = get<any>(`SELECT role FROM team_members WHERE team_id=? AND user_id=?`, [req.params.teamId, req.user!.id]);
      if (me?.role === "owner") throw badRequest("Owner must transfer ownership before leaving.");
    }
    transaction(() => {
      run(`UPDATE team_members SET status='removed' WHERE team_id=? AND user_id=?`, [req.params.teamId, targetId]);
      run(`DELETE FROM file_permissions WHERE team_id=? AND user_id=?`, [req.params.teamId, targetId]);
      // Mark encrypted packages shared to this team as needing re-share/re-encryption for future access.
      run(`UPDATE encrypted_videos SET reshare_required=1 WHERE id IN (SELECT resource_id FROM team_files WHERE team_id=? AND resource_type='encrypted_video')`, [req.params.teamId]);
    });
    teamAudit(req.params.teamId, req.user!.id, self ? "team.left" : "team.member_removed", targetId);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

teamsRouter.post("/:teamId/invitations", (req, res, next) => {
  try {
    requireRole(req.params.teamId, req.user!.id, ["owner","admin"]);
    const body = z.object({ username: z.string().trim().min(1) }).parse(req.body);
    const target = get<any>(`SELECT id, username FROM users WHERE username = ?`, [body.username]);
    if (!target) throw notFound("User not found.");
    const existing = get<any>(`SELECT id,status FROM team_members WHERE team_id=? AND user_id=?`, [req.params.teamId, target.id]);
    if (existing && existing.status === "active") throw conflict("User is already a team member.");
    const pending = get<any>(`SELECT id FROM team_invitations WHERE team_id=? AND invited_user_id=? AND status='pending'`, [req.params.teamId, target.id]);
    if (pending) throw conflict("Invitation already pending.");
    const inviteId = id();
    const token = crypto.randomBytes(24).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    run(`INSERT INTO team_invitations (id,team_id,invited_user_id,invited_by,status,token_hash,expires_at,created_at)
         VALUES (?,?,?,?, 'pending', ?, ?, ?)`, [inviteId, req.params.teamId, target.id, req.user!.id, tokenHash, now()+INVITE_TTL_MS, now()]);
    teamAudit(req.params.teamId, req.user!.id, "team.invited", target.id, { username: target.username });
    res.status(201).json({ ok: true, invitationId: inviteId });
  } catch (e) { next(e); }
});

teamsRouter.get("/:teamId/invitations", (req, res, next) => {
  try {
    requireRole(req.params.teamId, req.user!.id, ["owner","admin"]);
    const rows = all<any>(`SELECT i.*, u.username as invited_username, b.username as invited_by_username, t.name as team_name
      FROM team_invitations i JOIN users u ON u.id=i.invited_user_id JOIN users b ON b.id=i.invited_by JOIN teams t ON t.id=i.team_id
      WHERE i.team_id=? ORDER BY i.created_at DESC`, [req.params.teamId]);
    res.json({ invitations: rows.map(mapInvite) });
  } catch (e) { next(e); }
});

function mapInvite(r: any): TeamInvitationRecord {
  return { id:r.id, teamId:r.team_id, teamName:r.team_name, invitedUserId:r.invited_user_id, invitedUsername:r.invited_username,
    invitedBy:r.invited_by, invitedByUsername:r.invited_by_username, status:r.status, expiresAt:r.expires_at, createdAt:r.created_at, respondedAt:r.responded_at ?? null };
}

// --- team files / audit ---

teamsRouter.get("/:teamId/files", (req, res, next) => {
  try {
    requireMember(req.params.teamId, req.user!.id);
    const rows = all<any>(`SELECT tf.*, u.username as shared_by_username,
      COALESCE(sv.original_filename, ev.original_filename, pr.project_name) as name
      FROM team_files tf
      JOIN users u ON u.id=tf.shared_by
      LEFT JOIN signed_videos sv ON tf.resource_type='signed_video' AND sv.id=tf.resource_id
      LEFT JOIN encrypted_videos ev ON tf.resource_type='encrypted_video' AND ev.id=tf.resource_id
      LEFT JOIN projects pr ON tf.resource_type='project' AND pr.id=tf.resource_id
      WHERE tf.team_id=? ORDER BY tf.created_at DESC`, [req.params.teamId]);
    res.json({ files: rows.map(r => ({ id:r.id, teamId:r.team_id, resourceType:r.resource_type, resourceId:r.resource_id, sharedBy:r.shared_by, sharedByUsername:r.shared_by_username, visibility:r.visibility, createdAt:r.created_at, name:r.name })) });
  } catch (e) { next(e); }
});

teamsRouter.post("/:teamId/files", (req, res, next) => {
  try {
    requireRole(req.params.teamId, req.user!.id, ["owner","admin","editor"]);
    const body = z.object({ resourceType: z.enum(["signed_video","encrypted_video","project"]), resourceId: z.string().min(1), visibility: z.enum(["team","selected","public_verification"]).default("team") }).parse(req.body);
    // owner of resource or admin/owner can share
    const exists = get<any>(
      body.resourceType === "signed_video" ? `SELECT user_id as owner FROM signed_videos WHERE id=?` :
      body.resourceType === "encrypted_video" ? `SELECT sender_id as owner FROM encrypted_videos WHERE id=?` :
      `SELECT user_id as owner FROM projects WHERE id=?`, [body.resourceId]);
    if (!exists) throw notFound("Resource not found.");
    const m = getMembership(req.params.teamId, req.user!.id)!;
    if (exists.owner !== req.user!.id && !["owner","admin"].includes(m.role)) throw forbidden("Only resource owner or team admin/owner can share it.");
    const fid = id();
    try {
      run(`INSERT INTO team_files (id,team_id,resource_type,resource_id,shared_by,visibility,created_at) VALUES (?,?,?,?,?,?,?)`,
        [fid, req.params.teamId, body.resourceType, body.resourceId, req.user!.id, body.visibility, now()]);
    } catch (e:any) {
      if (String(e?.message||e).includes("UNIQUE")) throw conflict("Resource already shared with this team.");
      throw e;
    }
    teamAudit(req.params.teamId, req.user!.id, "team.file_shared", body.resourceId, { resourceType: body.resourceType, visibility: body.visibility });
    res.status(201).json({ ok: true, id: fid });
  } catch (e) { next(e); }
});

teamsRouter.delete("/:teamId/files/:fileId", (req, res, next) => {
  try {
    requireRole(req.params.teamId, req.user!.id, ["owner","admin"]);
    run(`DELETE FROM team_files WHERE id=? AND team_id=?`, [req.params.fileId, req.params.teamId]);
    teamAudit(req.params.teamId, req.user!.id, "team.file_unshared", req.params.fileId);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

teamsRouter.post("/:teamId/join-requests", (req, res, next) => {
  try {
    const team = get<any>(`SELECT id,name FROM teams WHERE id=?`, [req.params.teamId]);
    if (!team) throw notFound("Team not found.");
    const existing = get<any>(`SELECT id,status FROM team_members WHERE team_id=? AND user_id=?`, [req.params.teamId, req.user!.id]);
    if (existing && existing.status === "active") throw conflict("You are already a member of this team.");
    const pending = get<any>(`SELECT id FROM team_join_requests WHERE team_id=? AND user_id=? AND status='pending'`, [req.params.teamId, req.user!.id]);
    if (pending) throw conflict("Join request already pending.");
    const rid = id();
    run(`INSERT INTO team_join_requests (id,team_id,user_id,status,created_at) VALUES (?,?,?,?,?)`, [rid, req.params.teamId, req.user!.id, "pending", now()]);
    teamAudit(req.params.teamId, req.user!.id, "team.join_requested", rid, { username: req.user!.username });
    res.status(201).json({ ok: true, requestId: rid });
  } catch (e) { next(e); }
});

teamsRouter.get("/:teamId/join-requests", (req, res, next) => {
  try {
    requireRole(req.params.teamId, req.user!.id, ["owner","admin"]);
    const rows = all<any>(`SELECT jr.*, u.username FROM team_join_requests jr JOIN users u ON u.id=jr.user_id WHERE jr.team_id=? AND jr.status='pending' ORDER BY jr.created_at DESC`, [req.params.teamId]);
    res.json({ requests: rows.map(r => ({ id:r.id, teamId:r.team_id, userId:r.user_id, username:r.username, status:r.status, createdAt:r.created_at })) });
  } catch (e) { next(e); }
});

teamsRouter.post("/:teamId/join-requests/:requestId/approve", (req, res, next) => {
  try {
    requireRole(req.params.teamId, req.user!.id, ["owner","admin"]);
    const jr = get<any>(`SELECT * FROM team_join_requests WHERE id=? AND team_id=?`, [req.params.requestId, req.params.teamId]);
    if (!jr || jr.status !== "pending") throw notFound("Join request not found.");
    transaction(() => {
      run(`UPDATE team_join_requests SET status='approved', reviewed_by=?, reviewed_at=? WHERE id=?`, [req.user!.id, now(), jr.id]);
      const existing = get<any>(`SELECT id FROM team_members WHERE team_id=? AND user_id=?`, [jr.team_id, jr.user_id]);
      if (existing) run(`UPDATE team_members SET status='active' WHERE id=?`, [existing.id]);
      else run(`INSERT INTO team_members (id,team_id,user_id,role,status,joined_at) VALUES (?,?,?,?, 'active', ?)`, [id(), jr.team_id, jr.user_id, "viewer", now()]);
    });
    teamAudit(req.params.teamId, req.user!.id, "team.join_approved", jr.user_id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

teamsRouter.post("/:teamId/join-requests/:requestId/reject", (req, res, next) => {
  try {
    requireRole(req.params.teamId, req.user!.id, ["owner","admin"]);
    const jr = get<any>(`SELECT * FROM team_join_requests WHERE id=? AND team_id=?`, [req.params.requestId, req.params.teamId]);
    if (!jr || jr.status !== "pending") throw notFound("Join request not found.");
    run(`UPDATE team_join_requests SET status='rejected', reviewed_by=?, reviewed_at=? WHERE id=?`, [req.user!.id, now(), jr.id]);
    teamAudit(req.params.teamId, req.user!.id, "team.join_rejected", jr.user_id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

teamsRouter.get("/:teamId/audit", (req, res, next) => {
  try {
    requireRole(req.params.teamId, req.user!.id, ["owner","admin"]);
    const rows = all<any>(`SELECT a.*, u.username as actor_username FROM team_audit_logs a LEFT JOIN users u ON u.id=a.actor_id WHERE a.team_id=? ORDER BY a.created_at DESC LIMIT 200`, [req.params.teamId]);
    res.json({ events: rows.map(r => ({ id:r.id, teamId:r.team_id, actorId:r.actor_id, actorUsername:r.actor_username, action:r.action, resourceId:r.resource_id, metadata:r.metadata_json?JSON.parse(r.metadata_json):null, createdAt:r.created_at })) });
  } catch (e) { next(e); }
});
