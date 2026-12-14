/**
 * Project vault: a server-side copy of browser-stored Framewright projects.
 *
 * The editor itself keeps using IndexedDB (nothing about the editing workflow
 * changes); this service gives users an authenticated, local backup/restore
 * target and satisfies the "projects" table requirement of the design brief.
 * Project JSON is stored as text — never as a blob — and every row is scoped
 * to its owner.
 */

import { all, get, run } from "../db";
import { audit } from "../audit";
import { badRequest, forbidden, notFound } from "../errors";
import type { ProjectRecord } from "../../../shared/types";

interface ProjectRow {
  id: string;
  user_id: string;
  project_name: string;
  project_data: string;
  created_at: number;
  updated_at: number;
}

function toRecord(row: ProjectRow): ProjectRecord {
  return {
    id: row.id,
    userId: row.user_id,
    projectName: row.project_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface UpsertProjectInput {
  userId: string;
  id: string;
  projectName: string;
  projectData: unknown;
  ip?: string | null;
}

/** Creates or replaces a project owned by the caller. */
export function upsertProject(input: UpsertProjectInput): ProjectRecord {
  if (!input.id || typeof input.id !== "string" || input.id.length > 100) {
    throw badRequest("Project id is missing or malformed.");
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(input.projectData ?? {});
  } catch {
    throw badRequest("Project data is not JSON-serialisable.");
  }
  if (serialized.length > 32 * 1024 * 1024) {
    throw badRequest("Project data is too large (32 MB limit).");
  }

  const now = Date.now();
  const existing = get<ProjectRow>("SELECT * FROM projects WHERE id = ? AND user_id = ?", [input.id, input.userId]);
  if (existing) {
    run("UPDATE projects SET project_name = ?, project_data = ?, updated_at = ? WHERE id = ? AND user_id = ?", [
      input.projectName.slice(0, 200) || existing.project_name,
      serialized,
      now,
      input.id,
      input.userId,
    ]);
  } else {
    run(
      `INSERT INTO projects (id, user_id, project_name, project_data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [input.id, input.userId, input.projectName.slice(0, 200) || "Untitled project", serialized, now, now]
    );
  }

  audit({
    userId: input.userId,
    action: "project.backup",
    resourceType: "project",
    resourceId: input.id,
    result: "success",
    details: `Project "${input.projectName}" backed up to the local vault`,
    ip: input.ip,
  });

  return toRecord(get<ProjectRow>("SELECT * FROM projects WHERE id = ? AND user_id = ?", [input.id, input.userId]) as ProjectRow);
}

/** Lists project metadata for a user. */
export function listProjects(userId: string): ProjectRecord[] {
  return all<ProjectRow>(
    "SELECT * FROM projects WHERE user_id = ? ORDER BY updated_at DESC",
    [userId]
  ).map(toRecord);
}

/** Returns one project with its full JSON payload (owner only). */
export function getProject(userId: string, id: string): { record: ProjectRecord; data: unknown } {
  const row = get<ProjectRow>("SELECT * FROM projects WHERE id = ? AND user_id = ?", [id, userId]);
  if (!row) throw notFound("Project not found in the vault.");
  let data: unknown;
  try {
    data = JSON.parse(row.project_data);
  } catch {
    data = null;
  }
  return { record: toRecord(row), data };
}

/** Deletes a project from the vault (browser copy is untouched). */
export function deleteProject(userId: string, id: string): void {
  const row = get<ProjectRow>("SELECT * FROM projects WHERE id = ? AND user_id = ?", [id, userId]);
  if (!row) throw notFound("Project not found in the vault.");
  if (row.user_id !== userId) throw forbidden("That project belongs to another user.");
  run("DELETE FROM projects WHERE id = ? AND user_id = ?", [id, userId]);
  audit({
    userId,
    action: "project.delete_backup",
    resourceType: "project",
    resourceId: id,
    result: "success",
    details: `Project "${row.project_name}" removed from the vault`,
  });
}
