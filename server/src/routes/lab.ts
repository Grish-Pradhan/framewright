/**
 * Security Lab routes — lists the attack simulations and executes them
 * on demand against the live application code.
 */

import { Router } from "express";
import { requireAuth, rateLimit } from "../middleware/auth";
import { listSimulations, runSecurityLab } from "../services/lab";
import { badRequest } from "../errors";
import { audit } from "../audit";
import type { LabRunResult } from "../../../shared/types";

export const labRouter = Router();
labRouter.use(requireAuth);

/** `GET /api/lab` — simulation catalogue (no execution). */
labRouter.get("/", (_req, res) => {
  res.json({ simulations: listSimulations() });
});

/**
 * `POST /api/lab/run` — execute every simulation.
 * Each run generates throwaway identities and certificates, so it is
 * rate-limited and serialised (a second run while one is in flight is
 * refused rather than queued, to keep results readable).
 */
let running = false;

labRouter.post("/run", async (req, res, next) => {
  try {
    if (running) {
      throw badRequest("A lab run is already in progress. Wait for it to finish.");
    }
    if (!rateLimit(`lab:${req.user!.id}`, 6, 10 * 60_000)) {
      throw badRequest("Too many lab runs. Try again in a few minutes.");
    }

    running = true;
    let result: LabRunResult;
    try {
      result = await runSecurityLab();
    } finally {
      running = false;
    }

    audit({
      userId: req.user!.id,
      action: "lab.run",
      resourceType: "security_lab",
      resourceId: null,
      result: result.failed === 0 ? "success" : "failure",
      details: `${result.passed}/${result.passed + result.failed} attack simulations were correctly rejected (${result.durationMs} ms)`,
      ip: req.clientIp,
    });

    res.json({ result });
  } catch (error) {
    next(error);
  }
});
