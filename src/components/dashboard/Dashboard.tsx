/**
 * Framewright landing / workspace home.
 *
 * Visual direction adapted from the Cutroom reference: warm dark editorial,
 * Bricolage Grotesque display, timecode motif, yellow accent — but with real
 * Framewright product content and live local data (no fake marketing stats).
 */

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Film, Plus, Search, ShieldCheck, X } from "lucide-react";
import { useEditorStore } from "../../store/projectStore";
import { estimateStorage, listProjects } from "../../lib/db";
import type { Project } from "../../types";
import { useAuth } from "../../lib/security/authStore";
import { useAppView } from "../../lib/security/appView";
import { apiGet } from "../../lib/security/api";
import type { SecurityDashboard } from "../../../shared/types";
import { Btn, Spinner, formatBytes } from "../studio/ui";
import AppHeader from "../shell/AppHeader";

/* --------------------------------------------------------------- helpers */

function relTime(ts: number): string {
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day === 1) return "yesterday";
  if (day < 7) return `${day}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}`
    : `${m}:${String(ss).padStart(2, "0")}`;
}

function clipCount(project: Project): number {
  return project.tracks.reduce((n, track) => n + track.clips.length, 0);
}

const HEAD = "fw-label px-4 py-3 text-left font-medium whitespace-nowrap";
const CELL = "px-4 text-[13px] text-text-dim whitespace-nowrap";

/* ------------------------------------------------------------ project row */

function ProjectRow({ project, onOpen }: { project: Project; onOpen(p: Project): void }) {
  return (
    <tr className="h-12 transition-colors hover:bg-panel-raised/40">
      <td className="px-4 max-w-0">
        <button
          type="button"
          onClick={() => onOpen(project)}
          className="group flex items-center gap-2.5 w-full text-left rounded-sm"
          title={`Open “${project.name}”`}
        >
          <Film size={14} className="shrink-0 text-text-dim group-hover:text-accent" aria-hidden="true" />
          <span className="truncate text-[14px] font-medium text-text">{project.name}</span>
          <ArrowRight size={13} className="shrink-0 text-text-dim opacity-0 -translate-x-0.5 transition-all group-hover:opacity-100 group-hover:translate-x-0" aria-hidden="true" />
        </button>
      </td>
      <td className={`${CELL} text-right tabular-nums`}>{fmtDuration(project.duration)}</td>
      <td className={`${CELL} tabular-nums hidden md:table-cell`}>{project.settings.aspectRatio} · {project.fps} fps</td>
      <td className={`${CELL} text-right tabular-nums hidden lg:table-cell`}>{clipCount(project)}</td>
      <td className={`${CELL} text-right tabular-nums hidden xl:table-cell`}>{project.media.length}</td>
      <td className={`${CELL} text-right tabular-nums`}>{relTime(project.updatedAt)}</td>
    </tr>
  );
}

/* ------------------------------------------------------------ main screen */

export default function Dashboard() {
  const { status, user, refresh } = useAuth();
  const setView = useAppView((s) => s.setView);
  const setPage = useAppView((s) => s.setPage);
  const openProject = useEditorStore((s) => s.openProject);
  const newProject = useEditorStore((s) => s.newProject);

  const [projects, setProjects] = useState<Project[] | null>(null);
  const [projectError, setProjectError] = useState<string | null>(null);
  const [storage, setStorage] = useState<number | null>(null);
  const [filter, setFilter] = useState("");

  const [statsRaw, setStatsRaw] = useState<{ key: string; stats: SecurityDashboard | null; error: string | null } | null>(null);
  const statsKey = status === "authed" && user ? user.id : status;
  const stats = statsRaw?.key === statsKey ? statsRaw.stats : null;
  const statsError = statsRaw?.key === statsKey ? statsRaw.error : null;

  useEffect(() => { if (status === "loading") void refresh(); }, [status, refresh]);

  useEffect(() => {
    let cancelled = false;
    listProjects()
      .then((list) => { if (!cancelled) setProjects([...list].sort((a, b) => b.updatedAt - a.updatedAt)); })
      .catch((err: unknown) => { if (!cancelled) { setProjects([]); setProjectError(err instanceof Error ? err.message : String(err)); } });
    estimateStorage().then((est) => { if (!cancelled && est) setStorage(est.usage); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (status !== "authed") return;
    const key = user?.id ?? "authed";
    let cancelled = false;
    apiGet<{ dashboard: SecurityDashboard }>("/api/dashboard")
      .then((res) => { if (!cancelled) setStatsRaw({ key, stats: res.dashboard, error: null }); })
      .catch((err: unknown) => { if (!cancelled) setStatsRaw({ key, stats: null, error: err instanceof Error ? err.message : String(err) }); });
    return () => { cancelled = true; };
  }, [status, user?.id]);

  function openEditor(project: Project) {
    if (status !== "authed") { setView("studio"); return; }
    openProject(project);
    setView("editor");
  }
  function createProject() {
    if (status !== "authed") { setView("studio"); return; }
    newProject();
    setView("editor");
  }

  const filtered = useMemo(() => {
    if (!projects) return null;
    const needle = filter.trim().toLowerCase();
    if (!needle) return projects;
    return projects.filter((p) => p.name.toLowerCase().includes(needle));
  }, [projects, filter]);

  const recent = projects && projects.length > 0 ? projects[0] : null;

  return (
    <div className="h-full flex flex-col min-h-0 bg-canvas text-text">
      <AppHeader active="home" />

      <main className="flex-1 min-h-0 overflow-y-auto">
        {/* HERO ------------------------------------------------------- */}
        <section className="px-6 lg:px-10 pt-10 pb-14 lg:pt-14 lg:pb-16 border-b border-line/60">
          <div className="mx-auto max-w-[1312px] grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] gap-12 lg:gap-10 items-end">
            <div>
              <div className="inline-flex items-center gap-2.5 border border-line rounded-full px-3.5 py-2 mb-7">
                <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" aria-hidden="true" />
                <span className="font-mono text-[12px] font-medium tracking-[0.02em] text-text-dim">
                  00:00:00:00 — LOCAL VIDEO WORKSPACE
                </span>
              </div>

              <h1 className="font-display font-bold tracking-[-0.03em] leading-[0.95] text-[clamp(44px,6.2vw,84px)] max-w-[760px]">
                Edit the story.
                <span className="block text-accent">Prove the source.</span>
              </h1>

              <p className="mt-7 text-[18px] leading-[1.7] text-text-dim max-w-[560px]">
                Framewright is a local video editor with built-in signing, encryption, and verification.
                Projects stay in this browser. Private keys never leave it.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={createProject}
                  className="inline-flex items-center gap-2.5 h-12 px-7 rounded-full bg-accent text-[#0e0f11] text-[16px] font-semibold hover:bg-[#f0b72e] transition-colors"
                >
                  <Plus size={16} aria-hidden="true" />
                  New project
                </button>
                <button
                  type="button"
                  onClick={() => setView("studio")}
                  className="inline-flex items-center gap-2.5 h-12 px-6 rounded-full border border-line-strong text-text text-[16px] font-medium hover:bg-panel-raised transition-colors"
                >
                  <ShieldCheck size={16} className="text-text-dim" aria-hidden="true" />
                  Open Secure Studio
                </button>
              </div>

              <p className="mt-5 font-mono text-[12px] tracking-[0.01em] text-text-dim/80">
                Local projects · Browser-based editor · No cloud upload
              </p>
            </div>

            {/* Product frame / workspace snapshot */}
            <div className="min-w-0">
              <div className="rounded-[20px] border border-line bg-panel overflow-hidden">
                <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-line bg-panel-raised/40">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#3a3d43]" />
                    <span className="w-2.5 h-2.5 rounded-full bg-[#3a3d43]" />
                    <span className="w-2.5 h-2.5 rounded-full bg-[#3a3d43]" />
                  </div>
                  <span className="font-mono text-[11px] text-text-dim">workspace.framewright</span>
                  <span className="font-mono text-[11px] text-text-dim tabular-nums">
                    {projects ? `${projects.length} project${projects.length === 1 ? "" : "s"}` : "—"}
                  </span>
                </div>

                <div className="p-5">
                  {recent ? (
                    <button
                      type="button"
                      onClick={() => openEditor(recent)}
                      className="w-full text-left group rounded-[14px] border border-line bg-canvas/60 p-5 hover:border-line-strong transition-colors"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-mono text-[11px] text-text-dim">LAST OPENED</span>
                        <span className="font-mono text-[11px] text-text-dim tabular-nums">{relTime(recent.updatedAt)}</span>
                      </div>
                      <div className="mt-4 flex items-start gap-4">
                        <span className="w-12 h-12 rounded-xl bg-accent/10 border border-accent/25 flex items-center justify-center text-accent shrink-0">
                          <Film size={20} aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="font-display text-[24px] font-semibold tracking-[-0.02em] truncate">{recent.name}</p>
                          <p className="mt-1 text-[13px] text-text-dim tabular-nums">
                            {fmtDuration(recent.duration)} · {recent.settings.aspectRatio} · {recent.fps} fps · {clipCount(recent)} clips
                          </p>
                        </div>
                      </div>
                      <div className="mt-5 flex items-center justify-between gap-3 border-t border-line pt-4">
                        <span className="text-[13px] text-text-dim">Continue where you left off</span>
                        <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-accent">
                          Open project
                          <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                        </span>
                      </div>
                    </button>
                  ) : (
                    <div className="rounded-[14px] border border-dashed border-line bg-canvas/40 p-8 text-center">
                      <p className="font-display text-[22px] font-semibold tracking-[-0.01em]">No projects yet</p>
                      <p className="mt-2 text-[14px] text-text-dim">Create a project to start editing.</p>
                      <button type="button" onClick={createProject} className="mt-5 inline-flex items-center gap-2 h-10 px-5 rounded-full bg-accent text-[#0e0f11] text-[14px] font-semibold hover:bg-[#f0b72e] transition-colors">
                        <Plus size={15} aria-hidden="true" /> New project
                      </button>
                    </div>
                  )}

                  <div className="mt-4 grid grid-cols-3 gap-3">
                    {[
                      { label: "Storage", value: storage !== null ? formatBytes(storage) : "—" },
                      { label: "Projects", value: projects ? String(projects.length) : "—" },
                      { label: "Mode", value: "Local" },
                    ].map((item) => (
                      <div key={item.label} className="rounded-xl border border-line bg-canvas/40 px-4 py-3">
                        <p className="font-mono text-[10px] tracking-[0.06em] text-text-dim uppercase">{item.label}</p>
                        <p className="mt-1.5 text-[15px] font-semibold tabular-nums">{item.value}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* WORKSPACE -------------------------------------------------- */}
        <section className="px-6 lg:px-10 py-12 lg:py-14">
          <div className="mx-auto max-w-[1312px]">
            <div className="flex items-end justify-between gap-6 mb-8">
              <div>
                <p className="font-mono text-[12px] tracking-[0.06em] text-text-dim">
                  <span className="text-accent">01</span> — WORKSPACE
                </p>
                <h2 className="font-display text-[40px] sm:text-[48px] font-bold tracking-[-0.02em] leading-[1.05] mt-3">
                  Your projects, on this machine.
                </h2>
              </div>
              <div className="flex items-center gap-3">
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-dim pointer-events-none" aria-hidden="true" />
                  <input
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                    placeholder="Filter by name"
                    aria-label="Filter projects by name"
                    className="h-10 w-[220px] pl-9 pr-8 bg-transparent border border-line rounded-full text-[13px] text-text outline-none focus:border-accent placeholder:text-text-dim/60"
                  />
                  {filter ? (
                    <button type="button" onClick={() => setFilter("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-text-dim hover:text-text" title="Clear filter">
                      <X size={13} aria-hidden="true" /><span className="sr-only">Clear filter</span>
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            {projectError ? <p className="text-[13px] text-bad mb-4" role="alert">Could not read local projects: {projectError}</p> : null}

            <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_320px] items-start">
              <div className="border border-line rounded-[16px] overflow-hidden bg-panel/40">
                {filtered === null ? (
                  <div className="p-5 space-y-2" aria-busy="true"><div className="h-9 rounded bg-panel-raised/60 animate-pulse" /><div className="h-9 rounded bg-panel-raised/60 animate-pulse" /><div className="h-9 rounded bg-panel-raised/60 animate-pulse" /></div>
                ) : filtered.length === 0 ? (
                  <div className="px-6 py-12">
                    <p className="font-display text-[24px] font-semibold tracking-[-0.01em]">{filter ? "No matching projects" : "No projects yet"}</p>
                    <p className="text-[14px] text-text-dim mt-2 max-w-md leading-relaxed">
                      {filter ? `Nothing matches “${filter}”.` : "Projects are stored in this browser’s IndexedDB. Create one to start editing."}
                    </p>
                    <div className="mt-5">
                      {filter ? <Btn onClick={() => setFilter("")}>Clear filter</Btn> : <button type="button" onClick={createProject} className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-accent text-[#0e0f11] text-[14px] font-semibold hover:bg-[#f0b72e]"><Plus size={15} aria-hidden="true" /> New project</button>}
                    </div>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-line bg-panel-raised/30">
                          <th scope="col" className={HEAD}>Project</th>
                          <th scope="col" className={`${HEAD} text-right w-24`}>Duration</th>
                          <th scope="col" className={`${HEAD} hidden md:table-cell w-36`}>Format</th>
                          <th scope="col" className={`${HEAD} text-right hidden lg:table-cell w-16`}>Clips</th>
                          <th scope="col" className={`${HEAD} text-right hidden xl:table-cell w-16`}>Media</th>
                          <th scope="col" className={`${HEAD} text-right w-28`}>Modified</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">{filtered.map((project) => <ProjectRow key={project.id} project={project} onOpen={openEditor} />)}</tbody>
                    </table>
                  </div>
                )}
              </div>

              <aside className="space-y-6">
                <div>
                  <p className="font-mono text-[12px] tracking-[0.06em] text-text-dim mb-4"><span className="text-accent">02</span> — SECURE STUDIO</p>
                  {status === "loading" ? <Spinner label="Checking session…" /> : status === "anon" ? (
                    <div className="space-y-4">
                      <p className="text-[15px] text-text-dim leading-relaxed">Sign, encrypt, and verify video files with local keys and certificates. The editor works without an account.</p>
                      <button type="button" onClick={() => setView("studio")} className="inline-flex items-center gap-2 h-10 px-5 rounded-full border border-line-strong text-[14px] font-medium hover:bg-panel-raised transition-colors">
                        <ShieldCheck size={15} className="text-accent" aria-hidden="true" /> Sign in to Secure Studio
                      </button>
                      <dl className="text-[13px] border-t border-line mt-2">
                        {[["Keys", "Generated in this browser"], ["Certificates", "Issued by the local CA"], ["Audit", "Every action recorded"]].map(([k, v]) => (
                          <div key={k} className="flex items-baseline justify-between gap-3 py-2 border-b border-line"><dt className="text-text-dim">{k}</dt><dd className="text-text">{v}</dd></div>
                        ))}
                      </dl>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div>
                        <p className="text-[16px] font-medium">{user?.username}</p>
                        <p className="text-[13px] text-text-dim mt-1">Local account · session active</p>
                      </div>
                      {statsError ? <p className="text-[13px] text-warn leading-relaxed">Local API unavailable. Start it with <code className="fw-mono">npm run server</code>.</p> : stats ? (
                        <dl className="text-[13px] border-t border-line">
                          {[["Key pairs", String(stats.keyPairs)], ["Certificates", `${stats.activeCertificates} of ${stats.certificates} active`], ["Signed videos", String(stats.signedVideos)], ["Encrypted packages", String(stats.encryptedVideos)]].map(([k, v]) => (
                            <div key={k} className="flex items-baseline justify-between gap-3 py-2 border-b border-line"><dt className="text-text-dim">{k}</dt><dd className="tabular-nums">{v}</dd></div>
                          ))}
                        </dl>
                      ) : <Spinner label="Loading records…" />}
                      <div className="flex gap-2">
                        <Btn className="flex-1" onClick={() => setPage("vault")}>Open vault</Btn>
                        <Btn className="flex-1" onClick={() => setPage("activity")}>Activity</Btn>
                      </div>
                    </div>
                  )}
                </div>
              </aside>
            </div>

            <p className="text-[12px] text-text-dim/70 leading-relaxed border-t border-line mt-10 pt-4">
              Projects stored in IndexedDB · Accounts and audit records in local SQLite · Private keys as non-extractable CryptoKeys in this browser.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
