/**
 * Aggregated statistics for the Security Dashboard.
 */

import { all, get } from "../db";
import { recentAudit } from "../audit";
import type { AuditLogEntry, SecurityDashboard } from "../../../shared/types";

const EXPIRY_WARNING_DAYS = 30;

/** Maps a raw audit row to the API shape (camelCase, stable field names). */
function toAuditEntry(row: {
  id: string;
  user_id: string | null;
  username: string | null;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  timestamp: number;
  result: "success" | "failure";
  details: string | null;
}): AuditLogEntry {
  return {
    id: row.id,
    userId: row.user_id,
    username: row.username,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    result: row.result,
    details: row.details,
    timestamp: row.timestamp,
  };
}

export function getSecurityDashboard(userId: string): SecurityDashboard {
  const count = (sql: string, params: (string | number)[] = []): number => {
    const row = get<{ n: number }>(sql, params);
    return row?.n ?? 0;
  };

  const keyPairs = count("SELECT COUNT(*) AS n FROM key_pairs WHERE user_id = ?", [userId]);
  const certificates = count("SELECT COUNT(*) AS n FROM certificates WHERE user_id = ?", [userId]);
  const activeCertificates = count(
    "SELECT COUNT(*) AS n FROM certificates WHERE user_id = ? AND status = 'active'",
    [userId]
  );
  const revokedCertificates = count(
    "SELECT COUNT(*) AS n FROM certificates WHERE user_id = ? AND status = 'revoked'",
    [userId]
  );

  const horizon = Date.now() + EXPIRY_WARNING_DAYS * 86_400_000;
  const expiring = all<{ id: string; subject: string; expires_at: number }>(
    `SELECT id, subject, expires_at FROM certificates
      WHERE user_id = ? AND status = 'active' AND expires_at > ? AND expires_at <= ?
      ORDER BY expires_at ASC`,
    [userId, Date.now(), horizon]
  ).map((row) => ({
    id: row.id,
    subject: row.subject,
    expiresAt: row.expires_at,
    daysLeft: Math.max(0, Math.ceil((row.expires_at - Date.now()) / 86_400_000)),
  }));

  const signedVideos = count("SELECT COUNT(*) AS n FROM signed_videos WHERE user_id = ?", [userId]);
  const encryptedReceived = count("SELECT COUNT(*) AS n FROM encrypted_videos WHERE recipient_id = ?", [userId]);
  const encryptedSent = count("SELECT COUNT(*) AS n FROM encrypted_videos WHERE sender_id = ?", [userId]);

  const recentVerifications = recentAudit({ userId, action: "video.verify", limit: 8 }).map(toAuditEntry);
  const recentAuditEntries = recentAudit({ userId, limit: 12 }).map(toAuditEntry);

  const secureSessions = count(
    "SELECT COUNT(*) AS n FROM secure_sessions WHERE (initiator_id = ? OR recipient_id = ?) AND status != 'declined'",
    [userId, userId]
  );

  return {
    keyPairs,
    certificates,
    activeCertificates,
    revokedCertificates,
    expiringCertificates: expiring,
    signedVideos,
    encryptedVideos: encryptedReceived + encryptedSent,
    recentVerifications,
    recentAudit: recentAuditEntries,
    secureSessions,
  };
}
