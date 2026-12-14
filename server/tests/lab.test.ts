/**
 * Security Lab integration test.
 *
 * Executes every attack simulation against the live application code and
 * asserts that each protection actually holds.  If a simulation reports a
 * failure, this test fails — no results are pre-recorded.
 */

import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../src/index";
import { migrate } from "../src/migrate";
import { ensureLocalCa } from "../src/certificates/ca";
import { runSecurityLab, listSimulations } from "../src/services/lab";
import type { LabRunResult } from "../../shared/types";

let app: Express;
let agent: ReturnType<typeof request.agent>;

beforeAll(async () => {
  migrate();
  await ensureLocalCa();
  app = createApp();
  agent = request.agent(app);
  const res = await agent
    .post("/api/auth/register")
    .send({ username: "laboperator", email: "lab@test.local", password: "correct horse battery staple" });
  expect(res.status).toBe(201);
});

describe("security lab", () => {
  it("publishes the simulation catalogue without running anything", async () => {
    const res = await agent.get("/api/lab");
    expect(res.status).toBe(200);
    expect(res.body.simulations.length).toBeGreaterThanOrEqual(12);
    expect(res.body.simulations.every((sim: { expected: string }) => sim.expected.length > 0)).toBe(true);
  });

  it("requires authentication to run", async () => {
    const res = await request(app).post("/api/lab/run");
    expect(res.status).toBe(401);
  });

  it("runs every attack simulation and each protection holds", async () => {
    const result: LabRunResult = await runSecurityLab();

    expect(result.simulations.length).toBe(listSimulations().length);
    expect(result.failed, describeFailures(result)).toBe(0);
    expect(result.passed).toBe(result.simulations.length);

    // The eight simulations required by the brief must all be present.
    const required = [
      "video-tampering",
      "wrong-public-key",
      "encryption-tampering",
      "unauthorized-decryption",
      "expired-certificate",
      "revoked-certificate",
      "package-substitution",
      "replay",
    ];
    for (const id of required) {
      expect(result.simulations.some((sim) => sim.id === id), `missing simulation: ${id}`).toBe(true);
    }

    // Each simulation must have executed real steps, not just declared success.
    for (const sim of result.simulations) {
      expect(sim.steps.length, `${sim.id} has no steps`).toBeGreaterThan(0);
      expect(sim.steps.every((s) => s.ok), `${sim.id}: ${describeFailures(result)}`).toBe(true);
    }
  }, 180_000);

  it("exposes the same run through the HTTP endpoint", async () => {
    const res = await agent.post("/api/lab/run");
    expect(res.status).toBe(200);
    expect(res.body.result.failed).toBe(0);
    expect(res.body.result.passed).toBeGreaterThan(0);
  }, 180_000);
});

function describeFailures(result: LabRunResult): string {
  return result.simulations
    .filter((sim) => !sim.passed)
    .map((sim) => `${sim.id}: ${sim.steps.filter((s) => !s.ok).map((s) => `${s.label} — ${s.detail}`).join("; ")}`)
    .join(" | ");
}
