/**
 * Dashboard — the hub of the Security Studio.
 *
 * First screen after sign-in: a warm greeting, two hero destinations
 * (Video Editor and Secure Vault), quick actions for the crypto workflows,
 * live counters from `/api/dashboard`, and the most recent audit events.
 *
 * Every number is read from the local database at this moment — nothing is
 * cached or fabricated.
 */

import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Film,
  FlaskConical,
  KeyRound,
  LayoutDashboard,
  Lock,
  LockOpen,
  MessagesSquare,
  PenLine,
  ShieldCheck,
  Sparkles,
  Vault,
  Zap,
} from "lucide-react";
import { useAuth } from "../../../lib/security/authStore";
import { useAppView, type StudioPage } from "../../../lib/security/appView";
import { apiGet } from "../../../lib/security/api";
import { LOCAL_CA_DISCLAIMER } from "../../../../shared/constants";
import type { SecurityDashboard } from "../../../../shared/types";
import { Badge, Btn, Card, EmptyState, Spinner, formatTime } from "../ui";

/* ------------------------------------------------------------- fragments */

function Greeting() {
  const hour = new Date().getHours();
  if (hour < 5) return "Still up";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function HeroCard({
  gradient,
  border,
  icon: Icon,
  iconClass,
  title,
  description,
  cta,
  onClick,
  footer,
}: {
  gradient: string;
  border: string;
  icon: typeof Film;
  iconClass: string;
  title: string;
  description: string;
  cta: string;
  onClick(): void;
  footer: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`group relative text-left overflow-hidden rounded-xl border ${border} px-5 py-5 transition-all hover:-translate-y-0.5 hover:shadow-lg ${gradient}`}
    >
      <div className="flex items-start gap-4">
        <span
          className={`w-12 h-12 rounded-xl border flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${iconClass}`}
        >
          <Icon size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-base font-semibold tracking-tight">{title}</h2>
            <ArrowUpRight
              size={15}
              className="text-text-dim opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all"
            />
          </div>
          <p className="text-xs text-text-dim mt-1 leading-relaxed">{description}</p>
          <p className="text-[11px] font-medium mt-2.5 inline-flex items-center gap-1">
            {cta} <ArrowRight size={12} className="transition-transform group-hover:translate-x-0.5" />
          </p>
        </div>
      </div>
      <p className="text-[10px] text-text-dim/70 mt-3 border-t border-white/5 pt-2">{footer}</p>
      <div className="absolute -right-8 -top-8 w-32 h-32 rounded-full blur-2xl opacity-30 pointer-events-none" />
    </button>
  );
}

interface QuickAction {
  page: StudioPage;
  label: string;
  hint: string;
  icon: typeof Zap;
  tone: string;
}

const QUICK_ACTIONS: QuickAction[] = [
  { page: "sign", label: "Sign video", hint: "SHA-256 → ECDSA → .fwsig", icon: PenLine, tone: "text-accent bg-accent/10 border-accent/30" },
  { page: "verify", label: "Verify video", hint: "Re-hash the actual file", icon: ShieldCheck, tone: "text-emerald-400 bg-emerald-500/10 border-emerald-500/30" },
  { page: "encrypt", label: "Encrypt", hint: "AES-256-GCM + RSA-OAEP", icon: Lock, tone: "text-signal bg-signal/10 border-signal/30" },
  { page: "decrypt", label: "Decrypt", hint: "Open packages for you", icon: LockOpen, tone: "text-sky-400 bg-sky-500/10 border-sky-500/30" },
  { page: "channel", label: "Secure channel", hint: "Forward-secret messaging", icon: MessagesSquare, tone: "text-fuchsia-400 bg-fuchsia-500/10 border-fuchsia-500/30" },
  { page: "lab", label: "Security lab", hint: "Run 13 attack simulations", icon: FlaskConical, tone: "text-orange-400 bg-orange-500/10 border-orange-500/30" },
];

/* --------------------------------------------------------------- main page */

export default function DashboardPage() {
  const user = useAuth((s) => s.user);
  const setPage = useAppView((s) => s.setPage);
  const setView = useAppView((s) => s.setView);

  const [dashboard, setDashboard] = useState<SecurityDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiGet<{ dashboard: SecurityDashboard }>("/api/dashboard")
      .then((res) => {
        if (!cancelled) setDashboard(res.dashboard);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const today = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  return (
    <div className="max-w-4xl space-y-5">
      {/* ---------------------------------------------------------- greeting */}
      <div
        className="relative overflow-hidden rounded-xl border border-line px-5 py-5"
        style={{
          background:
            "radial-gradient(110% 150% at 10% -40%, rgba(139,92,246,0.28) 0%, rgba(139,92,246,0.06) 45%, transparent 70%), linear-gradient(135deg, #191b23 0%, #111218 75%)",
        }}
      >
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <p className="text-[11px] uppercase tracking-widest text-text-dim/80">{today}</p>
            <h1 className="font-display text-2xl font-semibold tracking-tight mt-1">
              <Greeting />, {user?.username ?? "there"}
            </h1>
            <p className="text-xs text-text-dim mt-1.5 max-w-lg leading-relaxed">
              Your media never leaves this machine, and neither do your keys. Everything below is live — click any
              card to work.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 justify-end">
            <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> local API online
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border border-signal/30 bg-signal/10 text-signal">
              <ShieldCheck size={11} /> local CA active
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border border-line bg-panel-raised text-text-dim">
              <LayoutDashboard size={11} /> session secured
            </span>
          </div>
        </div>
      </div>

      {error ? <EmptyState title="Could not load the dashboard" hint={error} /> : null}

      {/* ------------------------------------------------------ hero actions */}
      <div className="grid md:grid-cols-2 gap-4">
        <HeroCard
          gradient="bg-[linear-gradient(135deg,rgba(139,92,246,0.16),rgba(139,92,246,0.04)_55%,transparent)]"
          border="border-accent/35 hover:border-accent/60"
          icon={Film}
          iconClass="bg-accent/15 border-accent/40 text-accent"
          title="Video Editor"
          description="The full Framewright timeline editor — import, cut, text, effects, transitions and export. Unchanged from the original."
          cta="Open the editor"
          onClick={() => setView("editor")}
          footer="Projects persist in this browser's IndexedDB · exports stay local"
        />
        <HeroCard
          gradient="bg-[linear-gradient(135deg,rgba(245,184,75,0.16),rgba(245,184,75,0.04)_55%,transparent)]"
          border="border-signal/35 hover:border-signal/60"
          icon={Vault}
          iconClass="bg-signal/15 border-signal/40 text-signal"
          title="Secure Vault"
          description="Your keys, certificates, signed footage and encrypted packages — with restore, export and revoke in one place."
          cta="Open the vault"
          onClick={() => setPage("vault")}
          footer="Private keys stay non-extractable in this browser"
        />
      </div>

      {/* ----------------------------------------------------- quick actions */}
      <div>
        <div className="flex items-center gap-2 mb-2.5">
          <Sparkles size={14} className="text-accent" />
          <h2 className="text-sm font-display font-semibold">Quick actions</h2>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {QUICK_ACTIONS.map((action) => {
            const Icon = action.icon;
            return (
              <button
                key={action.page}
                onClick={() => setPage(action.page)}
                className="group flex items-center gap-3 rounded-xl border border-line bg-panel px-3.5 py-3 text-left transition-all hover:-translate-y-0.5 hover:border-accent/40"
              >
                <span className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${action.tone}`}>
                  <Icon size={15} />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-medium">{action.label}</span>
                  <span className="block text-[10px] text-text-dim truncate">{action.hint}</span>
                </span>
                <ArrowRight
                  size={13}
                  className="ml-auto text-text-dim opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all"
                />
              </button>
            );
          })}
        </div>
      </div>

      {/* ------------------------------------------------------------ stats */}
      {dashboard ? (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
          {[
            { label: "Key pairs", value: dashboard.keyPairs, hint: "public records" },
            { label: "Certificates", value: `${dashboard.activeCertificates}/${dashboard.certificates}`, hint: `${dashboard.revokedCertificates} revoked` },
            { label: "Signed videos", value: dashboard.signedVideos, hint: "verified on store" },
            { label: "Packages", value: dashboard.encryptedVideos, hint: "sent + received" },
            { label: "Channels", value: dashboard.secureSessions, hint: "forward-secret" },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-line bg-panel px-3.5 py-3 transition-colors hover:border-accent/30"
            >
              <p className="text-[10px] uppercase tracking-wider text-text-dim">{stat.label}</p>
              <p className="font-display text-2xl font-semibold mt-1">{stat.value}</p>
              <p className="text-[10px] text-text-dim/70 mt-0.5">{stat.hint}</p>
            </div>
          ))}
        </div>
      ) : (
        <Spinner label="Loading live counters…" />
      )}

      {/* ---------------------------------------------------------- activity */}
      {dashboard ? (
        <div className="grid lg:grid-cols-3 gap-4">
          <Card className="lg:col-span-2" title="Recent activity">
            {dashboard.recentAudit.length === 0 ? (
              <EmptyState title="Nothing recorded yet" hint="Your first signed or encrypted file will appear here." />
            ) : (
              <ul className="space-y-1.5">
                {dashboard.recentAudit.slice(0, 6).map((entry) => (
                  <li key={entry.id} className="flex items-center gap-2.5 text-xs border-b border-line/60 pb-1.5 last:border-0 last:pb-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        entry.result === "success" ? "bg-emerald-400" : "bg-red-400"
                      }`}
                    />
                    <span className="font-mono text-[11px] text-accent whitespace-nowrap">{entry.action}</span>
                    <span className="truncate flex-1 text-text-dim">{entry.details ?? entry.resourceType ?? ""}</span>
                    <span className="text-text-dim/70 shrink-0">{formatTime(entry.timestamp)}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 flex gap-2">
              <Btn onClick={() => setPage("activity")}>
                <Activity size={13} /> Full audit log
              </Btn>
              <Btn onClick={() => setPage("lab")}>
                <FlaskConical size={13} /> Run attack lab
              </Btn>
            </div>
          </Card>

          <Card title="Verifications">
            {dashboard.recentVerifications.length === 0 ? (
              <EmptyState title="No verifications yet" hint="Verify a signed video — results show up here." />
            ) : (
              <ul className="space-y-1.5">
                {dashboard.recentVerifications.slice(0, 5).map((entry) => (
                  <li key={entry.id} className="flex items-center gap-2 text-xs">
                    <Badge tone={entry.result === "success" ? "ok" : "bad"}>{entry.result}</Badge>
                    <span className="truncate flex-1 text-text-dim">{entry.details ?? entry.action}</span>
                    <span className="text-text-dim/70 shrink-0">{formatTime(entry.timestamp)}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3">
              <Btn variant="primary" onClick={() => setPage("verify")} className="w-full">
                <ShieldCheck size={13} /> Verify a video
              </Btn>
            </div>
          </Card>
        </div>
      ) : null}

      {/* ---------------------------------------------------------- footer */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <p className="text-[11px] text-text-dim/70 leading-relaxed max-w-2xl">{LOCAL_CA_DISCLAIMER}</p>
        <p className="text-[11px] text-text-dim/70 inline-flex items-center gap-1.5">
          <KeyRound size={12} /> Need a new key?{" "}
          <button className="text-accent hover:underline inline-flex items-center gap-0.5" onClick={() => setPage("keys")}>
            Key Management <ArrowUpRight size={11} />
          </button>
        </p>
      </div>
    </div>
  );
}
