import { useCallback, useEffect, useState } from "react";
import { Check, Link2, Plus, RefreshCw, Trash2, UserPlus, Users, X } from "lucide-react";
import { apiDelete, apiGet, apiPost } from "../../../lib/security/api";
import { Badge, Btn, Card, EmptyState, Input, Notice, PageHeader, Spinner } from "../ui";
import type { TeamInvitationRecord, TeamMemberRecord, TeamRecord } from "../../../../shared/types";

type TeamDetail = TeamRecord & { members?: TeamMemberRecord[]; invitations?: TeamInvitationRecord[] };

export default function TeamsPage() {
  const [teams, setTeams] = useState<TeamRecord[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [detail, setDetail] = useState<TeamDetail | null>(null);
  const [myInvites, setMyInvites] = useState<TeamInvitationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [t, inv] = await Promise.all([
        apiGet<{ teams: TeamRecord[] }>("/api/teams"),
        apiGet<{ invitations: TeamInvitationRecord[] }>("/api/invitations"),
      ]);
      setTeams(t.teams ?? []);
      setMyInvites((inv.invitations ?? []).filter((i) => i.status === "pending"));
      if (!selected && t.teams?.[0]) setSelected(t.teams[0].id);
      setLoading(false);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setLoading(false); }
  }, [selected]);

  const loadDetail = useCallback(async (teamId: string) => {
    if (!teamId) { setDetail(null); return; }
    try {
      const [t, m, i] = await Promise.all([
        apiGet<{ team: TeamRecord }>(`/api/teams/${teamId}`),
        apiGet<{ members: TeamMemberRecord[] }>(`/api/teams/${teamId}/members`),
        apiGet<{ invitations: TeamInvitationRecord[] }>(`/api/teams/${teamId}/invitations`).catch(() => ({ invitations: [] as TeamInvitationRecord[] })),
      ]);
      setDetail({ ...t.team, members: m.members ?? [], invitations: (i.invitations ?? []).filter(x => x.status === "pending") });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (selected) void loadDetail(selected); }, [selected, loadDetail]);

  async function createTeam() {
    if (!name.trim()) return;
    setBusy(true); setError(null);
    try {
      await apiPost("/api/teams", { name: name.trim(), description: description.trim() });
      setName(""); setDescription(""); setNotice("Team created.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  async function invite() {
    if (!selected || !inviteName.trim()) return;
    setBusy(true); setError(null);
    try {
      await apiPost(`/api/teams/${selected}/invitations`, { username: inviteName.trim() });
      setInviteName(""); setNotice("Invitation sent."); await loadDetail(selected);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  async function respond(invitationId: string, action: "accept" | "reject") {
    setBusy(true); setError(null);
    try {
      await apiPost(`/api/invitations/${invitationId}/${action}`, {});
      setNotice(action === "accept" ? "Invitation accepted." : "Invitation rejected.");
      await load(); if (selected) await loadDetail(selected);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  async function removeMember(userId: string) {
    if (!selected) return;
    if (!confirm("Remove this member from the team?")) return;
    try { await apiDelete(`/api/teams/${selected}/members/${userId}`); await loadDetail(selected); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function createShareLink() {
    const resourceType = (document.getElementById("share-resource-type") as HTMLSelectElement | null)?.value as "signed_video" | "encrypted_video" | undefined;
    const resourceId = (document.getElementById("share-resource-id") as HTMLInputElement | null)?.value?.trim();
    if (!resourceType || !resourceId) { setError("Enter resource type and resource id."); return; }
    setBusy(true); setError(null);
    try {
      const res = await apiPost<{ shareLink: { url: string } }>("/api/share-links", { resourceType, resourceId, permission: "download", expiresInHours: 24 });
      await navigator.clipboard?.writeText(res.shareLink.url).catch(() => {});
      setNotice(`Share link created (copied if allowed): ${res.shareLink.url}`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <PageHeader title="Teams" subtitle="Create teams, invite members, and share signed/encrypted resources with controlled access." actions={<Btn onClick={() => void load()}><RefreshCw size={14} /> Refresh</Btn>} />
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}
      {loading ? <Card><Spinner label="Loading teams..." /></Card> : null}

      <div className="grid lg:grid-cols-3 gap-5 items-start">
        <Card title="Your teams" className="lg:col-span-1">
          <div className="space-y-3">
            <Input placeholder="Team name" value={name} onChange={(e) => setName(e.target.value)} />
            <Input placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
            <Btn variant="primary" onClick={() => void createTeam()} disabled={busy || !name.trim()}><Plus size={14} /> Create team</Btn>
          </div>
          <div className="mt-4 border-t border-line pt-3 space-y-1">
            {teams.length === 0 ? <EmptyState title="No teams yet" hint="Create a team to collaborate." /> : teams.map((t) => (
              <button key={t.id} type="button" onClick={() => setSelected(t.id)} className={`w-full text-left px-3 py-2 rounded-[10px] border ${selected===t.id?"border-accent/40 bg-accent/[0.08]":"border-transparent hover:bg-panel-raised/40"}`}>
                <div className="flex items-center justify-between gap-2"><span className="text-[14px] font-medium truncate">{t.name}</span><Badge tone="neutral">{t.role}</Badge></div>
                {t.description ? <p className="text-[12px] text-text-dim mt-1 truncate">{t.description}</p> : null}
              </button>
            ))}
          </div>
        </Card>

        <div className="lg:col-span-2 space-y-5">
          <Card title="Team workspace" action={detail ? <Badge tone="info">{detail.role}</Badge> : undefined}>
            {!detail ? <EmptyState title="Select a team" hint="Choose a team to manage members and invitations." /> : (
              <div className="space-y-5">
                <div><p className="text-[18px] font-semibold">{detail.name}</p>{detail.description ? <p className="text-[14px] text-text-dim mt-1">{detail.description}</p> : null}</div>

                <div>
                  <p className="text-[13px] font-medium mb-2 flex items-center gap-2"><Users size={14}/> Members</p>
                  <div className="border border-line rounded-[10px] divide-y divide-line overflow-hidden">
                    {(detail.members ?? []).map((m) => (
                      <div key={m.id} className="flex items-center gap-3 px-3 py-2.5 text-[13px]">
                        <div className="min-w-0 flex-1"><p className="truncate">{m.username}</p><p className="text-[12px] text-text-dim">{m.email}</p></div>
                        <Badge tone={m.role === "owner" ? "warn" : "neutral"}>{m.role}</Badge>
                        {m.role !== "owner" ? <Btn onClick={() => void removeMember(m.userId)} title="Remove / leave"><Trash2 size={13}/></Btn> : null}
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-[13px] font-medium mb-2 flex items-center gap-2"><UserPlus size={14}/> Invite member</p>
                  <div className="flex gap-2">
                    <Input placeholder="Username to invite" value={inviteName} onChange={(e) => setInviteName(e.target.value)} />
                    <Btn variant="primary" onClick={() => void invite()} disabled={busy || !inviteName.trim()}>Invite</Btn>
                  </div>
                  <p className="text-[12px] text-text-dim mt-2">Invites are for existing registered users. Backend enforces role permissions.</p>
                </div>

                <div>
                  <p className="text-[13px] font-medium mb-2">Pending team invitations</p>
                  {(detail.invitations ?? []).length === 0 ? <p className="text-[13px] text-text-dim">No pending invitations.</p> : (
                    <ul className="space-y-2">{(detail.invitations ?? []).map((inv) => (
                      <li key={inv.id} className="flex items-center gap-3 border border-line rounded-[10px] px-3 py-2 text-[13px]">
                        <span className="flex-1 truncate">{inv.invitedUsername}</span>
                        <Badge tone="warn">pending</Badge>
                      </li>
                    ))}</ul>
                  )}
                </div>
              </div>
            )}
          </Card>

          <Card title="My invitations">
            {myInvites.length === 0 ? <EmptyState title="No pending invitations" hint="When someone invites you, it will appear here." /> : (
              <ul className="space-y-2">{myInvites.map((inv) => (
                <li key={inv.id} className="flex items-center gap-3 border border-line rounded-[10px] px-3 py-2 text-[13px]">
                  <div className="min-w-0 flex-1"><p className="truncate"><span className="font-medium">{inv.teamName}</span> <span className="text-text-dim">from {inv.invitedByUsername}</span></p></div>
                  <Btn variant="primary" onClick={() => void respond(inv.id, "accept")} disabled={busy}><Check size={13}/> Accept</Btn>
                  <Btn onClick={() => void respond(inv.id, "reject")} disabled={busy}><X size={13}/> Reject</Btn>
                </li>
              ))}</ul>
            )}
          </Card>

          <Card title="Share link (encrypted/signed package)">
            <p className="text-[13px] text-text-dim mb-3">Create an expiring download link for a resource you own. Recipients still need the right keys/cert context to decrypt/verify.</p>
            <div className="grid sm:grid-cols-3 gap-3">
              <select id="share-resource-type" className="w-full bg-canvas/40 border border-line-strong rounded-[10px] px-3.5 h-[42px] text-[14px] text-text">
                <option value="encrypted_video">Encrypted package (.fwenc)</option>
                <option value="signed_video">Signed package (.fwsig)</option>
              </select>
              <Input id="share-resource-id" placeholder="Resource ID" />
              <Btn variant="primary" onClick={() => void createShareLink()} disabled={busy}><Link2 size={14}/> Create link</Btn>
            </div>
            <p className="text-[12px] text-text-dim mt-3">Tip: copy resource IDs from Signed/Encrypted records (API responses) for now; UI can be expanded to pick from a list.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}