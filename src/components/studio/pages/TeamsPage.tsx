import { useCallback, useEffect, useState } from "react";
import { Check, Link2, Plus, RefreshCw, Shield, Trash2, UserPlus, Users, X } from "lucide-react";
import { apiDelete, apiDownload, apiGet, apiPost } from "../../../lib/security/api";
import { Badge, Btn, Card, EmptyState, Input, Notice, PageHeader, Spinner } from "../ui";
import type { TeamInvitationRecord, TeamMemberRecord, TeamRecord } from "../../../../shared/types";

type TeamFile = { id:string; teamId:string; resourceType:string; resourceId:string; sharedByUsername?:string; visibility:string; createdAt:number; name?:string };
type AuditEvent = { id:string; actorUsername?:string; action:string; resourceId?:string; createdAt:number };
type JoinReq = { id:string; userId:string; username:string; createdAt:number };

function JoinRequests({ teamId, onDone }: { teamId: string; onDone: ()=>Promise<void> }) {
  const [items,setItems]=useState<JoinReq[]>([]);
  const [err,setErr]=useState<string|null>(null);
  const load=useCallback(async()=>{ try{ const r=await apiGet<{requests:JoinReq[]}>(`/api/teams/${teamId}/join-requests`); setItems(r.requests??[]);}catch(e){ setErr(e instanceof Error?e.message:String(e)); } },[teamId]);
  useEffect(()=>{ void load(); },[load]);
  async function act(id:string, action:'approve'|'reject'){ try{ await apiPost(`/api/teams/${teamId}/join-requests/${id}/${action}`,{}); await load(); await onDone(); }catch(e){ setErr(e instanceof Error?e.message:String(e)); } }
  if (err) return <p className="text-[12px] text-bad">{err}</p>;
  if (items.length===0) return <p className="text-[13px] text-text-dim">No pending join requests.</p>;
  return <ul className="space-y-2">{items.map(r=>(<li key={r.id} className="flex items-center gap-3 border border-line rounded-[10px] px-3 py-2 text-[13px]"><span className="flex-1 truncate">{r.username}</span><Btn variant="primary" onClick={()=>void act(r.id,'approve')}>Approve</Btn><Btn onClick={()=>void act(r.id,'reject')}>Reject</Btn></li>))}</ul>;
}

export default function TeamsPage() {
  const [teams, setTeams] = useState<TeamRecord[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [detail, setDetail] = useState<TeamRecord | null>(null);
  const [members, setMembers] = useState<TeamMemberRecord[]>([]);
  const [teamInvites, setTeamInvites] = useState<TeamInvitationRecord[]>([]);
  const [files, setFiles] = useState<TeamFile[]>([]);
  const [audit, setAudit] = useState<AuditEvent[]>([]);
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
    if (!teamId) { setDetail(null); setMembers([]); setTeamInvites([]); setFiles([]); setAudit([]); return; }
    try {
      const [t, m, i, f] = await Promise.all([
        apiGet<{ team: TeamRecord }>(`/api/teams/${teamId}`),
        apiGet<{ members: TeamMemberRecord[] }>(`/api/teams/${teamId}/members`),
        apiGet<{ invitations: TeamInvitationRecord[] }>(`/api/teams/${teamId}/invitations`).catch(() => ({ invitations: [] as TeamInvitationRecord[] })),
        apiGet<{ files: TeamFile[] }>(`/api/teams/${teamId}/files`).catch(() => ({ files: [] as TeamFile[] })),
      ]);
      setDetail(t.team); setMembers(m.members ?? []); setTeamInvites((i.invitations ?? []).filter(x=>x.status==="pending")); setFiles(f.files ?? []);
      if (t.team.role === "owner" || t.team.role === "admin") {
        const a = await apiGet<{ events: AuditEvent[] }>(`/api/teams/${teamId}/audit`).catch(() => ({ events: [] as AuditEvent[] }));
        setAudit(a.events ?? []);
      } else setAudit([]);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (selected) void loadDetail(selected); }, [selected, loadDetail]);

  async function createTeam() {
    if (!name.trim()) return;
    setBusy(true); setError(null);
    try { await apiPost("/api/teams", { name: name.trim(), description: description.trim() }); setName(""); setDescription(""); setNotice("Team created."); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  async function invite() {
    if (!selected || !inviteName.trim()) return;
    setBusy(true); setError(null);
    try { await apiPost(`/api/teams/${selected}/invitations`, { username: inviteName.trim() }); setInviteName(""); setNotice("Invitation sent."); await loadDetail(selected); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  async function respond(invitationId: string, action: "accept" | "reject") {
    setBusy(true); setError(null);
    try { await apiPost(`/api/invitations/${invitationId}/${action}`, {}); setNotice(action === "accept" ? "Invitation accepted." : "Invitation rejected."); await load(); if (selected) await loadDetail(selected); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  async function removeMember(userId: string) {
    if (!selected || !confirm("Remove this member / leave team?")) return;
    try { await apiDelete(`/api/teams/${selected}/members/${userId}`); await load(); if (selected) await loadDetail(selected); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  async function changeRole(userId: string, role: string) {
    if (!selected) return;
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/teams/${selected}/members/${userId}`, { method:'PATCH', credentials:'include', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ role }) });
      if (!res.ok) { const j = await res.json().catch(()=>null); throw new Error(j?.error?.message || `Request failed (${res.status})`); }
      setNotice(role === 'owner' ? 'Ownership transferred.' : 'Role updated.'); await load(); await loadDetail(selected);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  async function shareToTeam() {
    if (!selected) return;
    const rt = (document.getElementById('team-share-type') as HTMLSelectElement).value;
    const rid = (document.getElementById('team-share-id') as HTMLInputElement).value.trim();
    if (!rid) return;
    setBusy(true); setError(null);
    try { await apiPost(`/api/teams/${selected}/files`, { resourceType: rt, resourceId: rid, visibility: 'team' }); setNotice('Shared with team.'); await loadDetail(selected); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  async function unshare(fileId: string) {
    if (!selected) return;
    try { await apiDelete(`/api/teams/${selected}/files/${fileId}`); await loadDetail(selected); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  async function createShareLink() {
    const resourceType = (document.getElementById("share-resource-type") as HTMLSelectElement | null)?.value;
    const resourceId = (document.getElementById("share-resource-id") as HTMLInputElement | null)?.value?.trim();
    if (!resourceType || !resourceId) { setError("Enter resource type and resource id."); return; }
    setBusy(true); setError(null);
    try {
      const res = await apiPost<{ shareLink: { url: string } }>(`/api/share-links`, { resourceType, resourceId, permission: "download", expiresInHours: 24 });
      await navigator.clipboard?.writeText(res.shareLink.url).catch(() => {});
      setNotice(`Share link created (copied if allowed): ${res.shareLink.url}`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  const myRole = detail?.role;
  const canManage = myRole === 'owner' || myRole === 'admin';

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <PageHeader title="Teams" subtitle="Create teams, invite members, share resources, and manage access." actions={<Btn onClick={() => void load()}><RefreshCw size={14} /> Refresh</Btn>} />
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}
      {loading ? <Card><Spinner label="Loading teams..." /></Card> : null}

      <div className="grid lg:grid-cols-3 gap-5 items-start">
        <Card title="Your teams" className="lg:col-span-1">
          <div className="space-y-3">
            <Input placeholder="Team name" value={name} onChange={(e) => setName(e.target.value)} />
            <Input placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
            <Btn variant="primary" onClick={() => void createTeam()} disabled={busy || !name.trim()}><Plus size={14} /> Create team</Btn>
            <div className="pt-3 border-t border-line mt-3 space-y-2">
              <p className="text-[13px] font-medium">Request to join a team</p>
              <Input id="join-team-id" placeholder="Team ID" />
              <Btn onClick={async()=>{ const tid=(document.getElementById('join-team-id') as HTMLInputElement)?.value.trim(); if(!tid) return; setBusy(true); setError(null); try{ await apiPost(`/api/teams/${tid}/join-requests`,{}); setNotice('Join request sent (owner/admin must approve).'); }catch(e){ setError(e instanceof Error?e.message:String(e)); } finally{ setBusy(false);} }} disabled={busy}>Request join</Btn>
            </div>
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
            {!detail ? <EmptyState title="Select a team" hint="Choose a team to manage members and resources." /> : (
              <div className="space-y-5">
                <div>
                  <p className="text-[18px] font-semibold">{detail.name}</p>
                  {detail.description ? <p className="text-[14px] text-text-dim mt-1">{detail.description}</p> : null}
                  <div className="mt-2 flex items-center gap-2 text-[12px] text-text-dim">
                    <span className="font-mono truncate">Team ID: {detail.id}</span>
                    <Btn onClick={async()=>{ try{ await navigator.clipboard.writeText(detail.id); setNotice('Team ID copied.'); }catch{ setError('Could not copy Team ID.'); } }}>Copy ID</Btn>
                  </div>
                </div>

                <div>
                  <p className="text-[13px] font-medium mb-2 flex items-center gap-2"><Users size={14}/> Members</p>
                  <div className="border border-line rounded-[10px] divide-y divide-line overflow-hidden">
                    {members.map((m) => (
                      <div key={m.id} className="flex items-center gap-3 px-3 py-2.5 text-[13px]">
                        <div className="min-w-0 flex-1"><p className="truncate">{m.username}</p><p className="text-[12px] text-text-dim">{m.email}</p></div>
                        <Badge tone={m.role === "owner" ? "warn" : "neutral"}>{m.role}</Badge>
                        {myRole === 'owner' && m.role !== 'owner' ? (
                          <label className="flex items-center gap-2 text-[12px] text-text-dim">
                            <span>Permission/role</span>
                            <select className="bg-canvas/40 border border-line-strong rounded-[8px] px-2 h-8 text-[12px] text-text" value={m.role} onChange={(e)=>void changeRole(m.userId, e.target.value)}>
                              <option value="viewer">viewer</option>
                              <option value="editor">editor</option>
                              <option value="admin">admin</option>
                              <option value="owner">transfer owner</option>
                            </select>
                          </label>
                        ) : null}
                        {m.role !== "owner" ? <Btn onClick={() => void removeMember(m.userId)} title="Remove / leave"><Trash2 size={13}/></Btn> : null}
                      </div>
                    ))}
                  </div>
                </div>

                {canManage ? (
                  <div>
                    <p className="text-[13px] font-medium mb-2">Pending join requests</p>
                    <JoinRequests teamId={selected} onDone={async()=>{ await load(); await loadDetail(selected); }} />
                  </div>
                ) : null}

                <div>
                  <p className="text-[13px] font-medium mb-2 flex items-center gap-2"><UserPlus size={14}/> Invite member</p>
                  <div className="flex gap-2">
                    <Input placeholder="Username to invite" value={inviteName} onChange={(e) => setInviteName(e.target.value)} />
                    <Btn variant="primary" onClick={() => void invite()} disabled={busy || !inviteName.trim()}>Invite</Btn>
                  </div>
                  <p className="text-[12px] text-text-dim mt-2">Invites are for existing registered users. Permissions are enforced server-side.</p>
                  {teamInvites.length > 0 ? <ul className="mt-3 space-y-2">{teamInvites.map((inv)=>(<li key={inv.id} className="flex items-center gap-3 border border-line rounded-[10px] px-3 py-2 text-[13px]"><span className="flex-1 truncate">{inv.invitedUsername}</span><Badge tone="warn">pending</Badge></li>))}</ul> : null}
                </div>

                <div>
                  <p className="text-[13px] font-medium mb-2 flex items-center gap-2"><Shield size={14}/> Team shared resources</p>
                  <div className="grid sm:grid-cols-3 gap-2 mb-3">
                    <select id="team-share-type" className="w-full bg-canvas/40 border border-line-strong rounded-[10px] px-3.5 h-[42px] text-[14px] text-text">
                      <option value="signed_video">Signed video</option>
                      <option value="encrypted_video">Encrypted package</option>
                      <option value="project">Project</option>
                    </select>
                    <Input id="team-share-id" placeholder="Resource ID" />
                    <Btn onClick={() => void shareToTeam()} disabled={busy}>Share to team</Btn>
                  </div>
                  {files.length === 0 ? <p className="text-[13px] text-text-dim">No resources shared with this team.</p> : (
                    <div className="border border-line rounded-[10px] divide-y divide-line overflow-hidden">
                      {files.map(f => (
                        <div key={f.id} className="flex items-center gap-3 px-3 py-2.5 text-[13px]">
                          <div className="min-w-0 flex-1"><p className="truncate">{f.name || f.resourceId}</p><p className="text-[12px] text-text-dim">{f.resourceType} · by {f.sharedByUsername} · <span className="font-mono">{f.resourceId}</span></p></div>
                          <Badge tone="neutral">{f.visibility}</Badge>
                          {f.resourceType === 'encrypted_video' ? <Btn onClick={() => void apiDownload(`/api/encrypted-videos/${f.resourceId}/package`, `${f.name || f.resourceId}.fwenc`)}>Download</Btn> : null}
                          {f.resourceType === 'signed_video' ? (
                            <>
                              <Btn onClick={() => void apiDownload(`/api/signed-videos/${f.resourceId}/video`, f.name || 'signed-video')}>Video</Btn>
                              <Btn onClick={() => void apiDownload(`/api/signed-videos/${f.resourceId}/signature`, `${f.name || 'signed-video'}.fwsig`)}>.fwsig</Btn>
                            </>
                          ) : null}
                          {canManage ? <Btn onClick={() => void unshare(f.id)}><Trash2 size={13}/></Btn> : null}
                        </div>
                      ))}
                    </div>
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
            <p className="text-[13px] text-text-dim mb-3">Create an expiring download link for a resource you own. Recipients still need matching keys/certificates to decrypt/verify.</p>
            <div className="grid sm:grid-cols-3 gap-3">
              <select id="share-resource-type" className="w-full bg-canvas/40 border border-line-strong rounded-[10px] px-3.5 h-[42px] text-[14px] text-text">
                <option value="encrypted_video">Encrypted package (.fwenc)</option>
                <option value="signed_video">Signed package (.fwsig)</option>
              </select>
              <Input id="share-resource-id" placeholder="Resource ID" />
              <Btn variant="primary" onClick={() => void createShareLink()} disabled={busy}><Link2 size={14}/> Create link</Btn>
            </div>
          </Card>

          {canManage && audit.length > 0 ? (
            <Card title="Team activity (admins/owners)">
              <div className="border border-line rounded-[10px] divide-y divide-line overflow-hidden">
                {audit.slice(0,20).map(ev => (
                  <div key={ev.id} className="px-3 py-2 text-[12px] flex gap-3"><span className="text-text-dim whitespace-nowrap">{new Date(ev.createdAt).toLocaleString()}</span><span className="font-medium">{ev.actorUsername || 'system'}</span><span className="text-text-dim">{ev.action}</span></div>
                ))}
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
