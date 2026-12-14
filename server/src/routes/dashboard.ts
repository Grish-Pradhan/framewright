/**
 * Dashboard and audit-log routes.
 */

import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { getSecurityDashboard } from "../services/dashboard";
import { recentAudit } from "../audit";
import { z } from "zod";

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

/** `GET /api/dashboard` — aggregated security posture for the current user. */
dashboardRouter.get("/", (req, res, next) => {
  try {
    res.json({ dashboard: getSecurityDashboard(req.user!.id) });
  } catch (error) {
    next(error);
  }
});

export const auditRouter = Router();
auditRouter.use(requireAuth);

/** `GET /api/audit?limit=&action=` — security activity feed. */
auditRouter.get("/", (req, res, next) => {
  try {
    const parsed = z
      .object({
        limit: z.coerce.number().int().min(1).max(500).optional(),
        action: z.string().max(80).optional(),
      })
      .safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const entries = recentAudit({
      userId: req.user!.id,
      limit: parsed.data.limit,
      action: parsed.data.action,
    }).map((row) => ({
      id: row.id,
      userId: row.user_id,
      username: row.username,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      result: row.result,
      details: row.details,
      timestamp: row.timestamp,
    }));
    res.json({ entries });
  } catch (error) {
    next(error);
  }
});
