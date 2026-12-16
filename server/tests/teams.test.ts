import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../src/index";
import { migrate } from "../src/migrate";
import { ensureLocalCa } from "../src/certificates/ca";

let app: Express;

async function registerUser(username: string) {
  const agent = request.agent(app);
  const res = await agent
    .post("/api/auth/register")
    .send({ username, email: `${username}@test.local`, password: "correct horse battery staple" });
  expect(res.status).toBe(201);
  return { agent, user: res.body.user as { id: string; username: string } };
}

describe("teams and share links", () => {
  beforeAll(async () => {
    process.env.FRAMEWRIGHT_DATA_DIR = process.env.FRAMEWRIGHT_DATA_DIR || `${process.cwd()}\\.tmp-test-data`;
    app = createApp();
    migrate();
    await ensureLocalCa();
  });

  it("creates team, invites member, accepts invitation", async () => {
    const owner = await registerUser(`owner_${Date.now()}`);
    const member = await registerUser(`member_${Date.now()}`);

    const teamRes = await owner.agent.post("/api/teams").send({ name: "Demo Team", description: "test" });
    expect(teamRes.status).toBe(201);
    const teamId = teamRes.body.team.id as string;

    const invRes = await owner.agent.post(`/api/teams/${teamId}/invitations`).send({ username: member.user.username });
    expect(invRes.status).toBe(201);

    const myInv = await member.agent.get("/api/invitations");
    expect(myInv.status).toBe(200);
    const invite = myInv.body.invitations.find((i: any) => i.teamId === teamId && i.status === "pending");
    expect(invite).toBeTruthy();

    const accept = await member.agent.post(`/api/invitations/${invite.id}/accept`).send({});
    expect(accept.status).toBe(200);

    const members = await owner.agent.get(`/api/teams/${teamId}/members`);
    expect(members.status).toBe(200);
    expect(members.body.members.some((m: any) => m.userId === member.user.id)).toBe(true);
  });

  it("prevents unauthorized member management", async () => {
    const owner = await registerUser(`own2_${Date.now()}`);
    const viewer = await registerUser(`view2_${Date.now()}`);
    const teamRes = await owner.agent.post("/api/teams").send({ name: "Team2", description: "" });
    const teamId = teamRes.body.team.id;
    const invRes = await owner.agent.post(`/api/teams/${teamId}/invitations`).send({ username: viewer.user.username });
    expect(invRes.status).toBe(201);
    const inv = (await viewer.agent.get("/api/invitations")).body.invitations.find((i: any) => i.teamId === teamId);
    await viewer.agent.post(`/api/invitations/${inv.id}/accept`).send({});

    // viewer cannot invite
    const badInvite = await viewer.agent.post(`/api/teams/${teamId}/invitations`).send({ username: owner.user.username });
    expect(badInvite.status).toBe(403);
  });
});