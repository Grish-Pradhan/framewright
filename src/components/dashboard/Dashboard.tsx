/**
 * Framewright workspace — the landing view of the application.
 *
 * A dense, scan-first project list: toolbar, data table, and a context rail
 * that reports the real state of the local instance (session, record counts,
 * audit trail).  Everything shown is read at this moment:
 *
 *   projects → this browser's IndexedDB      storage → StorageManager estimate
 *   security → /api/dashboard (local API)    session → HttpOnly cookie
 *
 * No marketing copy, no decorative tiles: hairline structure, one accent, and
 * typography that carries the hierarchy.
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

/** Compact relative timestamp: "just now", "5m ago", "yesterday", "Mar 3". */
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

/** Seconds → "m:ss" or "h:mm:ss". */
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

const HEAD = "fw-label px-3 py-2 text-left font-medium whitespace-nowrap";
const CELL = "px-4 text-[13px] text-text-dim whitespace-nowrap";

/* ------------------------------------------------------------ project row */

function ProjectRow({ project, onOpen }: { project: Project; onOpen(p: Project): void }) {
  return (
    <tr className="relative h-11 transition-colors hover:bg-panel-raised/50 focus-within:bg-panel-raised/50">
      <td className="px-4 max-w-0">
        <button
          type="button"
          onClick={() => onOpen(project)}
          className="group flex items-center gap-2 w-full text-left rounded-sm"
          title={`Open “${project.name}”`}
        >
          <Film
            size={14}
            className="shrink-0 text-text-dim group-hover:text-accent"
            aria-hidden="true"
          />
          <span className="truncate text-[14px] font-medium text-text">{project.name}</span>
          <ArrowRight
            size={13}
            className="shrink-0 text-text-dim opacity-0 -translate-x-0.5 transition-all group-hover:opacity-100 group-hover:translate-x-0"
            aria-hidden="true"
          />
        </button>
      </td>
      <td className={`${CELL} text-right tabular-nums`}>{fmtDuration(project.duration)}</td>
      <td className={`${CELL} tabular-nums hidden md:table-cell`}>
        {project.settings.aspectRatio} · {project.fps} fps
      </td>
      <td className={`${CELL} text-right tabular-nums hidden lg:table-cell`}>
        {clipCount(project)}
      </td>
      <td className={`${CELL} text-right tabular-nums hidden xl:table-cell`}>
        {project.media.length}
      </td>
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

  /* Security counters are keyed to the identity they were fetched for, so a
     signed-out or switched-user render derives null without an effect reset. */
  const [statsRaw, setStatsRaw] = useState<{
    key: string;
    stats: SecurityDashboard | null;
    error: string | null;
  } | null>(null);
  const statsKey = status === "authed" && user ? user.id : status;
  const stats = statsRaw?.key === statsKey ? statsRaw.stats : null;
  const statsError = statsRaw?.key === statsKey ? statsRaw.error : null;

  useEffect(() => {
    if (status === "loading") void refresh();
  }, [status, refresh]);

  useEffect(() => {
    let cancelled = false;
    listProjects()
      .then((list) => {
        if (cancelled) return;
        setProjects([...list].sort((a, b) => b.updatedAt - a.updatedAt));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setProjects([]);
        setProjectError(err instanceof Error ? err.message : String(err));
      });
    estimateStorage()
      .then((est) => {
        if (!cancelled && est) setStorage(est.usage);
      })
      .catch(() => {
        /* StorageManager is optional — omit the figure when unavailable. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (status !== "authed") return;
    const key = user?.id ?? "authed";
    let cancelled = false;
    apiGet<{ dashboard: SecurityDashboard }>("/api/dashboard")
      .then((res) => {
        if (!cancelled) setStatsRaw({ key, stats: res.dashboard, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setStatsRaw({ key, stats: null, error: err instanceof Error ? err.message : String(err) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [status, user?.id]);

  function openEditor(project: Project) {
    openProject(project);
    setView("editor");
  }

  function createProject() {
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

  /* ------------------------------------------------------------- render */

  return (
    <div className="h-full flex flex-col min-h-0">
      <AppHeader active="home" />

      <main className="flex-1 min-h-0 overflow-y-auto fw-workspace-bg">
        <div className="mx-auto w-full max-w-[1680px] px-5 sm:px-6 lg:px-8 py-8">
          {/* Workspace header ------------------------------------------- */}
          <div className="flex flex-wrap items-end justify-between gap-6 pb-6 border-b border-line">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.1em] text-text-dim mb-3">Workspace</p>
              <h1 className="text-[36px] font-semibold tracking-[-0.025em] leading-[1.1]">Projects</h1>
              <p className="text-[15px] text-text-dim mt-3 max-w-2xl leading-relaxed">
                Local video projects stored in this browser. Open a project to edit, or start something new.
              </p>
              <div className="flex items-center gap-4 mt-4 text-[13px] text-text-dim tabular-nums">
                <span>{projects === null ? "Reading local storage…" : `${projects.length} project${projects.length === 1 ? "" : "s"}`}</span>
                {storage !== null ? <span className="text-text-dim/70">{formatBytes(storage)} used</span> : null}
                <span className="text-text-dim/70">IndexedDB · local only</span>
              </div>
            </div>

            <div className="flex items-center gap-3 pb-1">
              <div className="relative">
                <Search
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-text-dim pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  placeholder="Filter by name"
                  aria-label="Filter projects by name"
                  className="h-[36px] w-[240px] pl-9 pr-8 bg-panel/80 border border-line rounded text-[13px] text-text outline-none focus:border-accent placeholder:text-text-dim/60"
                />
                {filter ? (
                  <button
                    type="button"
                    onClick={() => setFilter("")}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 inline-flex items-center justify-center rounded text-text-dim hover:text-text hover:bg-panel-raised"
                    title="Clear filter"
                  >
                    <X size={13} aria-hidden="true" />
                    <span className="sr-only">Clear filter</span>
                  </button>
                ) : null}
              </div>
              <Btn variant="primary" onClick={createProject}>
                <Plus size={15} aria-hidden="true" /> New project
              </Btn>
            </div>
          </div>

          {projectError ? (
            <p className="text-[13px] text-bad mt-4" role="alert">
              Could not read local projects: {projectError}
            </p>
          ) : null}

          {recent && !filter ? (
            <button
              type="button"
              onClick={() => openEditor(recent)}
              className="mt-6 w-full text-left group flex items-center gap-5 px-5 py-4 rounded border border-line bg-panel hover:border-line-strong transition-colors"
            >
              <span className="w-11 h-11 shrink-0 rounded bg-accent/12 border border-accent/25 flex items-center justify-center text-accent">
                <Film size={20} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-text-dim">Continue editing</span>
                <span className="block text-[18px] font-semibold tracking-[-0.01em] mt-1 truncate">{recent.name}</span>
                <span className="block text-[13px] text-text-dim mt-1 tabular-nums">
                  {fmtDuration(recent.duration)} · {recent.settings.aspectRatio} · {recent.fps} fps · edited {relTime(recent.updatedAt)}
                </span>
              </span>
              <span className="shrink-0 inline-flex items-center gap-2 text-[13px] font-medium text-accent">
                Open project
                <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </span>
            </button>
          ) : null}

          <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px] items-start">
            {/* Project table ------------------------------------------ */}
            <section className="fw-panel rounded overflow-hidden" aria-label="Projects">
              {filtered === null ? (
                <div className="p-3 space-y-2" aria-busy="true" aria-label="Loading projects">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="h-8 rounded-sm bg-panel-raised/60 animate-pulse" />
                  ))}
                </div>
              ) : filtered.length === 0 ? (
                <div className="px-5 py-10">
                  <p className="text-[15px] font-medium">
                    {filter ? "No matching projects" : "No projects yet"}
                  </p>
                  <p className="text-[13px] text-text-dim mt-1.5 max-w-md leading-relaxed">
                    {filter
                      ? `Nothing in this browser matches “${filter}”.`
                      : "Projects live in this browser's IndexedDB. Create one to import media, cut on the timeline, then export or sign the result."}
                  </p>
                  <div className="mt-4">
                    {filter ? (
                      <Btn onClick={() => setFilter("")}>Clear filter</Btn>
                    ) : (
                      <Btn variant="primary" onClick={createProject}>
                        <Plus size={14} aria-hidden="true" /> New project
                      </Btn>
                    )}
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-line bg-panel-raised/40">
                        <th scope="col" className={HEAD}>
                          Project
                        </th>
                        <th scope="col" className={`${HEAD} text-right w-24`}>
                          Duration
                        </th>
                        <th scope="col" className={`${HEAD} hidden md:table-cell w-36`}>
                          Format
                        </th>
                        <th scope="col" className={`${HEAD} text-right hidden lg:table-cell w-16`}>
                          Clips
                        </th>
                        <th scope="col" className={`${HEAD} text-right hidden xl:table-cell w-16`}>
                          Media
                        </th>
                        <th scope="col" className={`${HEAD} text-right w-28`}>
                          Modified
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {filtered.map((project) => (
                        <ProjectRow key={project.id} project={project} onOpen={openEditor} />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Context rail ------------------------------------------ */}
            <aside className="space-y-6" aria-label="Session and security">
              {status === "loading" ? (
                <Spinner label="Checking session…" />
              ) : status === "anon" ? (
                <>
                  <section>
                    <h2 className="fw-label mb-3">Secure Studio</h2>
                    <p className="text-[13px] text-text-dim leading-relaxed">
                      Signing, encryption and certificate management need a local account. The
                      editor and your projects stay available without one.
                    </p>
                    <Btn variant="primary" className="w-full mt-3" onClick={() => setView("studio")}>
                      <ShieldCheck size={14} aria-hidden="true" /> Sign in
                    </Btn>
                  </section>

                  <section>
                    <h2 className="fw-label mb-3">How it works</h2>
                    <dl className="text-[13px] border-t border-line">
                      {[
                        ["Keys", "Generated in this browser"],
                        ["Certificates", "Issued by the local CA"],
                        ["Audit", "Every action recorded"],
                      ].map(([term, detail]) => (
                        <div
                          key={term}
                          className="flex items-baseline justify-between gap-3 py-2 border-b border-line"
                        >
                          <dt className="text-text-dim shrink-0">{term}</dt>
                          <dd className="text-text text-right">{detail}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                </>
              ) : (
                <>
                  <section>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <h2 className="fw-label">Session</h2>
                      <span className="flex items-center gap-1.5 text-xs text-text-dim">
                        <span className="w-1.5 h-1.5 rounded-full bg-ok" aria-hidden="true" />
                        Active
                      </span>
                    </div>
                    <p className="text-[15px] font-medium truncate">{user?.username}</p>
                    <p className="text-xs text-text-dim mt-1">
                      Local account · HttpOnly session cookie
                    </p>
                    <div className="flex items-center gap-2 mt-3">
                      <Btn className="flex-1" onClick={() => setPage("vault")}>
                        Open vault
                      </Btn>
                      <Btn className="flex-1" onClick={() => setPage("activity")}>
                        Activity
                      </Btn>
                    </div>
                  </section>

                  <section>
                    <h2 className="fw-label mb-3">Security records</h2>
                    {statsError ? (
                      <p className="text-[13px] text-warn leading-relaxed">
                        Local API unreachable — counters unavailable. Start it with{" "}
                        <code className="fw-mono">npm run server</code>.
                      </p>
                    ) : stats ? (
                      <dl className="text-[13px] border-t border-line">
                        {(
                          [
                            ["Key pairs", String(stats.keyPairs)],
                            ["Certificates", `${stats.activeCertificates} of ${stats.certificates} active`],
                            ["Signed videos", String(stats.signedVideos)],
                            ["Encrypted packages", String(stats.encryptedVideos)],
                          ] as const
                        ).map(([term, value]) => (
                          <div
                            key={term}
                            className="flex items-baseline justify-between gap-3 py-2 border-b border-line"
                          >
                            <dt className="text-text-dim">{term}</dt>
                            <dd className="text-text tabular-nums text-right">{value}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <Spinner label="Loading counters…" />
                    )}
                  </section>

                  <section>
                    <div className="flex items-baseline justify-between gap-2 mb-1">
                      <h2 className="fw-label">Recent activity</h2>
                      <button
                        type="button"
                        onClick={() => setPage("activity")}
                        className="text-xs text-text-dim hover:text-text rounded-sm"
                      >
                        View all
                      </button>
                    </div>
                    {stats && stats.recentAudit.length > 0 ? (
                      <ul className="text-[13px]">
                        {stats.recentAudit.slice(0, 5).map((entry) => (
                          <li
                            key={entry.id}
                            className="flex items-center gap-2.5 py-2 border-b border-line last:border-0"
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                entry.result === "success" ? "bg-ok" : "bg-bad"
                              }`}
                              aria-hidden="true"
                            />
                            <span className="fw-mono text-text shrink-0 max-w-[96px] truncate">
                              {entry.action}
                            </span>
                            <span className="flex-1" />
                            <span className="text-xs text-text-dim tabular-nums shrink-0">
                              {relTime(entry.timestamp)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[13px] text-text-dim py-1.5">
                        {stats ? "No actions recorded yet." : "Waiting for the local API…"}
                      </p>
                    )}
                  </section>
                </>
              )}
            </aside>
          </div>

          <p className="text-xs text-text-dim/70 leading-relaxed border-t border-line mt-8 pt-4">
            Projects: IndexedDB · Accounts and audit records: local SQLite · Private keys:
            non-extractable CryptoKeys in this browser.
          </p>
        </div>
      </main>
    </div>
  );
}
