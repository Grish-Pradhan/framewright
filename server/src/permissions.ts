import { get } from "./db";
import { forbidden, notFound } from "./errors";
import type { FilePermissionType, ResourceType } from "../../shared/types";

export function hasPermission(userId: string, resourceType: ResourceType, resourceId: string, permission: FilePermissionType): boolean {
  // owner checks
  if (resourceType === "signed_video") {
    const row = get<any>(`SELECT user_id FROM signed_videos WHERE id=?`, [resourceId]);
    if (!row) return false;
    if (row.user_id === userId) return true;
  }
  if (resourceType === "encrypted_video") {
    const row = get<any>(`SELECT sender_id, recipient_id FROM encrypted_videos WHERE id=?`, [resourceId]);
    if (!row) return false;
    if (row.sender_id === userId || row.recipient_id === userId) return true;
  }
  if (resourceType === "project") {
    const row = get<any>(`SELECT user_id FROM projects WHERE id=?`, [resourceId]);
    if (!row) return false;
    if (row.user_id === userId) return true;
  }

  const perm = get<any>(`SELECT id FROM file_permissions WHERE resource_type=? AND resource_id=? AND user_id=? AND permission_type=?`,
    [resourceType, resourceId, userId, permission]);
  if (perm) return true;

  // team visibility
  const team = get<any>(`
    SELECT tf.visibility, tm.role
    FROM team_files tf
    JOIN team_members tm ON tm.team_id=tf.team_id AND tm.user_id=? AND tm.status='active'
    WHERE tf.resource_type=? AND tf.resource_id=?
    LIMIT 1`, [userId, resourceType, resourceId]);
  if (!team) return false;
  if (team.visibility === "team" || team.visibility === "selected") {
    if (permission === "view") return true;
    if (permission === "verify") return true;
    if (permission === "download") return team.role !== "viewer" ? true : hasExplicit(userId, resourceType, resourceId, "download");
    if (permission === "edit") return ["owner","admin","editor"].includes(team.role);
  }
  if (team.visibility === "public_verification" && permission === "verify") return true;
  return false;
}

function hasExplicit(userId: string, resourceType: ResourceType, resourceId: string, permission: FilePermissionType) {
  return !!get<any>(`SELECT id FROM file_permissions WHERE resource_type=? AND resource_id=? AND user_id=? AND permission_type=?`,
    [resourceType, resourceId, userId, permission]);
}

export function assertPermission(userId: string, resourceType: ResourceType, resourceId: string, permission: FilePermissionType) {
  // ensure resource exists
  const exists = resourceExists(resourceType, resourceId);
  if (!exists) throw notFound("Resource not found.");
  if (!hasPermission(userId, resourceType, resourceId, permission)) throw forbidden("Access denied.");
}

export function resourceExists(resourceType: ResourceType, resourceId: string): boolean {
  if (resourceType === "signed_video") return !!get(`SELECT id FROM signed_videos WHERE id=?`, [resourceId]);
  if (resourceType === "encrypted_video") return !!get(`SELECT id FROM encrypted_videos WHERE id=?`, [resourceId]);
  if (resourceType === "project") return !!get(`SELECT id FROM projects WHERE id=?`, [resourceId]);
  return false;
}