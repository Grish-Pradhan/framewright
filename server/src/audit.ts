/**
 * Security audit log.
 *
 * Every security-relevant action (login, key registration, certificate issue /
 * revoke, signing, verification, decryption, channel handshake) is recorded
 * with the acting user, the resource touched, an outcome and free-text detail.
 * The Security Activity page reads this table.
 *
 * Logging must never throw into the request path: a failed audit write is
 * reported on the console but does not fail the operation.
 */

import { randomUUID } from "node:crypto";
import { run, all } from "./db";

export type AuditResult = "success" | "failure";

export interface AuditInput {
  userId?: string | null;
  action: string;
  resourceType?: string | null;
  resourceId?: string | null;
  result: AuditResult;
  details?: string | null;
  ip?: string | null;
}

/** Writes one audit row. */
export function audit(input: AuditInput): void {
  try {
    run(
      `INSERT INTO security_audit_logs (id, user_id, action, resource_type, resource_id, timestamp, result, details, ip)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
        input.userId ?? null,
        input.action,
        input.resourceType ?? null,
        input.resourceId ?? null,
        Date.now(),
        input.result,
        input.details ?? null,
        input.ip ?? null,
      ]
    );
  } catch (error) {
    console.error(`[framewright] failed to write audit log for ${input.action}:`, error);
  }
}

export interface AuditRow {
  id: string;
  user_id: string | null;
  username: string | null;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  timestamp: number;
  result: AuditResult;
  details: string | null;
}

/** Reads recent audit entries (optionally for one user). */
export function recentAudit(options: { userId?: string; limit?: number; action?: string } = {}): AuditRow[] {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  if (options.userId) {
    clauses.push("a.user_id = ?");
    params.push(options.userId);
  }
  if (options.action) {
    clauses.push("a.action = ?");
    params.push(options.action);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  return all<AuditRow>(
    `SELECT a.id, a.user_id, u.username, a.action, a.resource_type, a.resource_id,
            a.timestamp, a.result, a.details
       FROM security_audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       ${where}
      ORDER BY a.timestamp DESC
      LIMIT ?`,
    [...params, limit]
  );
}
