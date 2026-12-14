/**
 * Security Studio — the security half of Framewright.
 *
 * Shell only: navigation, authentication gate and layout.  Every page is a
 * real operation against the local API / browser vault (see the individual
 * page files).
 */

import {
  Activity,
  ArrowLeft,
  BadgeCheck,
  FlaskConical,
  KeyRound,
  Lock,
  LockOpen,
  LogOut,
  MessagesSquare,
  PenLine,
  Share2,
  ShieldCheck,
  Vault,
} from "lucide-react";
import { useEffect } from "react";
import { useAuth } from "../../lib/security/authStore";
import { useAppView, type StudioPage } from "../../lib/security/appView";
import AuthGate from "./AuthGate";
import VaultPage from "./pages/VaultPage";
import KeysPage from "./pages/KeysPage";
import CertificatesPage from "./pages/CertificatesPage";
import SignPage from "./pages/SignPage";
import VerifyPage from "./pages/VerifyPage";
import EncryptPage from "./pages/EncryptPage";
import DecryptPage from "./pages/DecryptPage";
import SharingPage from "./pages/SharingPage";
import ChannelPage from "./pages/ChannelPage";
import LabPage from "./pages/LabPage";
import ActivityPage from "./pages/ActivityPage";
import { Spinner } from "./ui";

interface NavItem {
  page: StudioPage;
  label: string;
  icon: typeof KeyRound;
  group: "overview" | "keys" | "videos" | "exchange" | "assurance";
}

const NAV: NavItem[] = [
  { page: "vault", label: "Secure Vault", icon: Vault, group: "overview" },
  { page: "keys", label: "Key Management", icon: KeyRound, group: "keys" },
  { page: "certificates", label: "Certificate Manager", icon: BadgeCheck, group: "keys" },
  { page: "sign", label: "Sign Video", icon: PenLine, group: "videos" },
  { page: "verify", label: "Verify Video", icon: ShieldCheck, group: "videos" },
  { page: "encrypt", label: "Encrypt Video", icon: Lock, group: "videos" },
  { page: "decrypt", label: "Decrypt Video", icon: LockOpen, group: "videos" },
  { page: "sharing", label: "Secure Sharing", icon: Share2, group: "exchange" },
  { page: "channel", label: "Secure Channel", icon: MessagesSquare, group: "exchange" },
  { page: "lab", label: "Security Lab", icon: FlaskConical, group: "assurance" },
  { page: "activity", label: "Security Activity", icon: Activity, group: "assurance" },
];

const GROUP_LABELS: Record<NavItem["group"], string> = {
  overview: "Overview",
  keys: "Identity",
  videos: "Videos",
  exchange: "Exchange",
  assurance: "Assurance",
};

const PAGES: Record<StudioPage, () => React.JSX.Element> = {
  vault: VaultPage,
  keys: KeysPage,
  certificates: CertificatesPage,
  sign: SignPage,
  verify: VerifyPage,
  encrypt: EncryptPage,
  decrypt: DecryptPage,
  sharing: SharingPage,
  channel: ChannelPage,
  lab: LabPage,
  activity: ActivityPage,
};

export default function SecurityStudio() {
  const { status, user, refresh, logout } = useAuth();
  const page = useAppView((s) => s.page);
  const setPage = useAppView((s) => s.setPage);
  const setView = useAppView((s) => s.setView);

  useEffect(() => {
    if (status === "loading") void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (status === "loading") {
    return (
      <div className="h-full flex items-center justify-center">
        <Spinner label="Contacting the local server…" />
      </div>
    );
  }

  if (status === "anon") return <AuthGate />;

  const ActivePage = PAGES[page];

  const groups: NavItem["group"][] = ["overview", "keys", "videos", "exchange", "assurance"];

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Header ------------------------------------------------------- */}
      <header className="h-14 shrink-0 flex items-center justify-between px-4 border-b border-line bg-panel">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => setView("home")}
            className="flex items-center gap-1.5 text-xs text-text-dim hover:text-text px-2 py-1.5 rounded-md hover:bg-panel-raised"
            title="Back to the Framewright dashboard"
          >
            <ArrowLeft size={14} />
            <span className="hidden sm:inline">Dashboard</span>
          </button>
          <button
            onClick={() => setView("editor")}
            className="flex items-center gap-1.5 text-xs text-text-dim hover:text-text px-2 py-1.5 rounded-md hover:bg-panel-raised"
            title="Back to the video editor"
          >
            Editor
          </button>
          <div className="w-px h-5 bg-line" />
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-md bg-accent/15 border border-accent/40 flex items-center justify-center">
              <ShieldCheck size={14} className="text-accent" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-sm font-semibold tracking-tight leading-none">Secure Studio</p>
              <p className="text-[10px] text-text-dim leading-none mt-1">Local PKI &amp; video security</p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-text-dim hidden md:inline">{user?.username}</span>
          <button
            onClick={() => void logout()}
            className="flex items-center gap-1.5 text-xs text-text-dim hover:text-text px-2.5 py-1.5 rounded-md hover:bg-panel-raised"
            title="Sign out"
          >
            <LogOut size={14} />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex min-h-0">
        {/* Side navigation ------------------------------------------- */}
        <nav className="w-52 shrink-0 border-r border-line bg-panel overflow-y-auto py-3 px-2 space-y-4">
          {groups.map((group) => {
            const items = NAV.filter((item) => item.group === group);
            if (items.length === 0) return null;
            return (
              <div key={group}>
                <p className="px-2 mb-1 text-[10px] font-semibold uppercase tracking-wider text-text-dim/70">
                  {GROUP_LABELS[group]}
                </p>
                <ul className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const active = item.page === page;
                    return (
                      <li key={item.page}>
                        <button
                          onClick={() => setPage(item.page)}
                          className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-left transition-colors ${
                            active
                              ? "bg-accent/15 text-text border border-accent/30"
                              : "text-text-dim hover:text-text hover:bg-panel-raised border border-transparent"
                          }`}
                        >
                          <Icon size={14} className={active ? "text-accent" : ""} />
                          {item.label}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>

        {/* Page content ----------------------------------------------- */}
        <main className="flex-1 min-w-0 overflow-y-auto px-6 py-5">
          <ActivePage />
        </main>
      </div>
    </div>
  );
}
