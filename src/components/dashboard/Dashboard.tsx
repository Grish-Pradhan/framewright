/**
 * Framewright Dashboard — the global landing page of the application.
 *
 * Design intent: a calm, product-grade workspace overview, not a marketing
 * page.  Everything shown here is real data read at this moment:
 *
 *   - projects   → this browser's IndexedDB (`framewright-db`)
 *   - security   → `/api/dashboard` on the local API (only when signed in)
 *   - storage    → `navigator.storage.estimate()`
 *
 * The dashboard works signed-out: the editor is open to everyone, while the
 * Secure Studio rail explains itself and offers a sign-in.  No gradients, no
 * decorative tiles — hairline structure, one accent, typographic hierarchy.
 */

import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  Film,
  FlaskConical,
  LayoutDashboard,
  Plus,
  ShieldCheck,
  Vault,
} from "lucide-react";
import { useEditorStore } from "../../store/projectStore";
import { estimateStorage, listProjects } from "../../lib/db";
import type { Project } from "../../types";
import { useAuth } from "../../lib/security/authStore";
import { useAppView, type StudioPage } from "../../lib/security/appView";
import { apiGet } from "../../lib/security/api";
import type { SecurityDashboard } from "../../../shared/types";
import { Btn, Spinner, formatBytes } from "../studio/ui";
import logo from "../../../logo.png";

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

/** Micro label used above sections — the one recurring typographic motif. */
function Label({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-dim">{children}</p>
  );
}

/* ------------------------------------------------------------ project row */

function ProjectRow({ project, onOpen }: { project: Project; onOpen(p: Project): void }) {
  const clips = clipCount(project);
  return (
    <tr
      onClick={() => onOpen(project)}
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(project);
        }
      }}
      className="cursor-pointer hover:bg-panel-raised/70 group outline-none focus-visible:bg-panel-raised"
      title={`Open "${project.name}"`}
    >
      <td className="px-4 py-2.5 max-w-0">
        <span className="flex items-center gap-2.5 min-w-0">
          <Film size={14} className="text-text-dim shrink-0 group-hover:text-accent" />
          <span className="truncate text-sm font-medium">{project.name}</span>
        </span>
      </td>
      <td className="px-3 py-2.5 text-right text-xs tabular-nums text-text-dim whitespace-nowrap">
        {fmtDuration(project.duration)}
      </td>
      <td className="px-3 py-2.5 text-xs tabular-nums text-text-dim whitespace-nowrap hidden md:table-cell">
        {project.settings.aspectRatio} · {project.fps} fps
      </td>
      <td className="px-3 py-2.5 text-right text-xs tabular-nums text-text-dim hidden lg:table-cell">
        {clips}
      </td>
      <td className="px-3 py-2.5 text-right text-xs tabular-nums text-text-dim hidden xl:table-cell">
        {project.media.length}
      </td>
      <td className="px-4 py-2.5 text-right whitespace-nowrap">
        <span className="inline-flex items-center justify-end gap-2 text-[11px] text-text-dim tabular-nums">
          {relTime(project.updatedAt)}
          <ArrowRight
            size={13}
            className="opacity-0 -translate-x-1 transition-all group-hover:opacity-100 group-hover:translate-x-0"
          />
        </span>
      </td>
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

  /* Security counters are stored keyed to the identity they were fetched
     for; anything else (signed out, switched user) derives to null without
     needing a state reset inside an effect. */
  const [statsRaw, setStatsRaw] = useState<{
    key: string;
    stats: SecurityDashboard | null;
    error: string | null;
  } | null>(null);
  const statsKey = status === "authed" && user ? user.id : status;
  const stats = statsRaw?.key === statsKey ? statsRaw.stats : null;
  const statsError = statsRaw?.key === statsKey ? statsRaw.error : null;

  /* Session probe (the store makes this a no-op if already resolved). */
  useEffect(() => {
    if (status === "loading") void refresh();
  }, [status, refresh]);

  /* Projects + storage: read once on mount. */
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
        /* storage API is optional — silently omit */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /* Security counters: only fetched when signed in; the derived values above
     go back to null on their own when the session changes. */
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
          setStatsRaw({
            key,
            stats: null,
            error: err instanceof Error ? err.message : String(err),
          });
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

  const recent = projects && projects.length > 0 ? projects[0] : null;

  /* ------------------------------------------------------------- render */

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Header — mirrors the editor's top bar for continuity ------------ */}
      <header className="h-14 shrink-0 flex items-center justify-between px-4 border-b border-line bg-panel">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => setView("home")}
            className="flex items-center gap-2 shrink-0"
            title="Dashboard"
          >
            <div className="relative w-8 h-8 rounded-lg bg-black overflow-hidden flex items-center justify-center" aria-label="Framewright logo">
              <img
                src={logo}
                alt="Framewright"
                className="absolute max-w-none w-[91px] h-[91px] left-[-28px] top-[-23px]"
              />
            </div>
            <span className="font-display font-semibold text-[15px] tracking-tight text-text hidden sm:inline">
              Framewright
            </span>
          </button>
          <div className="w-px h-5 bg-line mx-1 hidden sm:block" />
          <span className="text-sm text-text-dim hidden sm:flex items-center gap-1.5">
            <LayoutDashboard size={14} />
            Dashboard
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          {status === "authed" && user ? (
            <span className="text-xs text-text-dim hidden md:inline">{user.username}</span>
          ) : null}
          <button
            onClick={() => setView("studio")}
            className="flex items-center gap-1.5 text-xs text-text-dim hover:text-text bg-panel-raised hover:bg-line/60 border border-line px-2.5 py-1.5 rounded-md transition-colors"
            title="Open Secure Studio — signing, encryption, certificates"
          >
            <ShieldCheck size={15} className="text-accent" />
            <span className="hidden md:inline">Secure Studio</span>
          </button>
        </div>
      </header>

      {/* Scrollable body ------------------------------------------------- */}
      <main className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1720px] px-5 sm:px-6 lg:px-8 2xl:px-12 py-6">
          {/* Page toolbar ---------------------------------------------- */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-line">
            <div className="flex items-baseline gap-3 min-w-0">
              <h1 className="font-display text-[17px] font-semibold tracking-tight">Projects</h1>
              <span className="text-xs text-text-dim tabular-nums">
                {projects ? `${projects.length} in this browser` : "reading local storage…"}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {storage !== null ? (
                <span className="text-[11px] text-text-dim/80 tabular-nums hidden sm:inline">
                  {formatBytes(storage)} used
                </span>
              ) : null}
              <Btn variant="primary" onClick={createProject}>
                <Plus size={15} /> New project
              </Btn>
            </div>
          </div>

          {projectError ? (
            <p className="text-xs text-red-400 mt-3">Could not read projects: {projectError}</p>
          ) : null}

          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px] items-start pt-4">
            <div className="space-y-5">
              {/* Continue editing ------------------------------------- */}
              {recent ? (
                <button
                  onClick={() => openEditor(recent)}
                  className="w-full flex items-center gap-4 rounded-md border border-line bg-panel px-4 py-3 text-left transition-colors hover:border-accent/40 group"
                >
                  <span className="w-9 h-9 shrink-0 rounded-md bg-accent/10 border border-accent/30 flex items-center justify-center text-accent">
                    <Film size={17} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <Label>Continue editing</Label>
                    <span className="block text-sm font-medium mt-0.5 truncate">{recent.name}</span>
                    <span className="block text-[11px] text-text-dim mt-0.5 tabular-nums">
                      {fmtDuration(recent.duration)} · {recent.settings.aspectRatio} · edited{" "}
                      {relTime(recent.updatedAt)}
                    </span>
                  </span>
                  <span className="hidden sm:flex items-center gap-1.5 text-xs font-medium text-accent shrink-0">
                    Open
                    <ArrowRight
                      size={14}
                      className="transition-transform group-hover:translate-x-0.5"
                    />
                  </span>
                </button>
              ) : null}

              {/* Projects --------------------------------------------- */}
              <section>

              <div className="rounded-md border border-line bg-panel overflow-hidden">
                {projects === null ? (
                  <div className="py-10 flex justify-center">
                    <Spinner label="Loading projects…" />
                  </div>
                ) : projects.length === 0 ? (
                  <div className="py-12 px-6 text-center">
                    <span className="w-10 h-10 mx-auto rounded-lg bg-panel-raised border border-line flex items-center justify-center text-text-dim">
                      <Film size={18} />
                    </span>
                    <p className="text-sm font-medium mt-3">No projects yet</p>
                    <p className="text-xs text-text-dim mt-1 max-w-xs mx-auto leading-relaxed">
                      Create your first project — import media, cut it on the timeline, then export
                      or sign the result.
                    </p>
                    <div className="mt-4 flex justify-center">
                      <Btn variant="primary" onClick={createProject}>
                        <Plus size={15} /> New project
                      </Btn>
                    </div>
                  </div>
                ) : (
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-line bg-panel-raised/40 text-[10px] uppercase tracking-[0.14em] text-text-dim">
                        <th className="px-4 py-2 font-semibold">Project</th>
                        <th className="px-3 py-2 font-semibold text-right w-24">Duration</th>
                        <th className="px-3 py-2 font-semibold hidden md:table-cell w-36">Format</th>
                        <th className="px-3 py-2 font-semibold text-right hidden lg:table-cell w-20">
                          Clips
                        </th>
                        <th className="px-3 py-2 font-semibold text-right hidden xl:table-cell w-20">
                          Media
                        </th>
                        <th className="px-4 py-2 font-semibold text-right w-32">Modified</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {projects.map((project) => (
                        <ProjectRow key={project.id} project={project} onOpen={openEditor} />
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
            </div>

            {/* Security rail ------------------------------------------- */}
            <aside className="space-y-4">
              <div className="rounded-md border border-line bg-panel overflow-hidden">
                <div className="flex items-center gap-2 px-4 py-3 border-b border-line">
                  <ShieldCheck size={14} className="text-accent" />
                  <h2 className="text-sm font-semibold font-display">Secure Studio</h2>
                </div>

                <div className="p-4">
                  {status === "loading" ? (
                    <Spinner label="Checking session…" />
                  ) : status === "anon" ? (
                    /* -------------------------------- signed out ------- */
                    <div className="space-y-3.5">
                      <p className="text-xs text-text-dim leading-relaxed">
                        Sign in to manage keys, issue certificates, and sign or encrypt videos with
                        a local public-key infrastructure.
                      </p>
                      <ul className="space-y-1.5">
                        {[
                          "Keys generated in this browser, never uploaded",
                          "X.509 certificates from a local CA",
                          "Every action written to an audit log",
                        ].map((line) => (
                          <li key={line} className="flex items-start gap-2 text-xs text-text-dim">
                            <Check size={13} className="text-accent shrink-0 mt-0.5" />
                            {line}
                          </li>
                        ))}
                      </ul>
                      <Btn variant="primary" className="w-full" onClick={() => setView("studio")}>
                        Sign in to Secure Studio
                      </Btn>
                    </div>
                  ) : (
                    /* -------------------------------- signed in -------- */
                    <div className="space-y-3.5">
                      {statsError ? (
                        <p className="text-[11px] text-signal leading-relaxed">
                          Local API unreachable — counters unavailable ({statsError}). Start it with{" "}
                          <code className="font-mono">npm run server</code>.
                        </p>
                      ) : null}

                      <div className="flex items-center gap-2.5">
                        <span className="w-8 h-8 rounded-full bg-accent/15 border border-accent/40 flex items-center justify-center text-accent text-xs font-semibold uppercase">
                          {user?.username?.charAt(0)}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{user?.username}</p>
                          <p className="text-[11px] text-text-dim">signed in · local session</p>
                        </div>
                      </div>

                      {stats ? (
                        <div className="border-t border-line pt-1">
                          {(
                            [
                              ["Key pairs", String(stats.keyPairs)],
                              [
                                "Certificates",
                                `${stats.activeCertificates}/${stats.certificates}`,
                              ],
                              ["Signed videos", String(stats.signedVideos)],
                              ["Encrypted packages", String(stats.encryptedVideos)],
                            ] as const
                          ).map(([label, value]) => (
                            <div
                              key={label}
                              className="flex items-center justify-between py-1.5 border-b border-line/60 last:border-0"
                            >
                              <span className="text-xs text-text-dim">{label}</span>
                              <span className="text-sm font-display font-semibold tabular-nums">
                                {value}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : !statsError ? (
                        <div className="border-t border-line pt-3">
                          <Spinner label="Loading counters…" />
                        </div>
                      ) : null}

                      <Btn variant="primary" className="w-full" onClick={() => setPage("vault")}>
                        Open Secure Vault
                      </Btn>

                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { page: "lab" as StudioPage, label: "Lab", icon: FlaskConical },
                            { page: "activity" as StudioPage, label: "Activity", icon: Activity },
                            { page: "sign" as StudioPage, label: "Sign", icon: ShieldCheck },
                          ]
                        ).map(({ page, label, icon: Icon }) => (
                          <button
                            key={page}
                            onClick={() => setPage(page)}
                            className="flex items-center justify-center gap-1.5 rounded-md border border-line bg-panel-raised hover:bg-line/60 text-xs font-medium py-1.5 transition-colors"
                          >
                            <Icon size={12} className="text-text-dim" />
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Recent activity (signed in only) -------------------- */}
              {status === "authed" && stats && stats.recentAudit.length > 0 ? (
                <div className="rounded-md border border-line bg-panel overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-line">
                    <div className="flex items-center gap-2">
                      <Vault size={14} className="text-signal" />
                      <h2 className="text-sm font-semibold font-display">Recent activity</h2>
                    </div>
                    <button
                      onClick={() => setPage("activity")}
                      className="text-[11px] text-accent hover:underline"
                    >
                      View all
                    </button>
                  </div>
                  <ul className="px-4 py-2">
                    {stats.recentAudit.slice(0, 5).map((entry) => (
                      <li
                        key={entry.id}
                        className="flex items-center gap-2.5 py-1.5 border-b border-line/50 last:border-0 text-xs"
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            entry.result === "success" ? "bg-emerald-400" : "bg-red-400"
                          }`}
                        />
                        <span className="font-mono text-[11px] text-accent shrink-0">
                          {entry.action}
                        </span>
                        <span className="truncate flex-1 text-text-dim">
                          {entry.details ?? entry.resourceType ?? ""}
                        </span>
                        <span className="text-text-dim/70 shrink-0 tabular-nums">
                          {relTime(entry.timestamp)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </aside>
          </div>

          {/* Footer note ------------------------------------------------ */}
          <p className="text-[11px] text-text-dim/70 leading-relaxed border-t border-line mt-6 pt-3">
            All local: projects in IndexedDB, accounts and records in SQLite, private keys as
            non-extractable CryptoKeys in this browser. No cloud services.
          </p>
        </div>
      </main>
    </div>
  );
}
