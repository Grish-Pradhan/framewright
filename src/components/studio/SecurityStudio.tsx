/**
 * Security Studio - the security half of Framewright.
 *
 * Shell only: navigation, authentication gate and layout.  Every page is a
 * real operation against the local API / browser vault (see the individual
 * page files).
 */

import {
  Activity,
  BadgeCheck,
  FlaskConical,
  KeyRound,
  Lock,
  LockOpen,
  MessagesSquare,
  PenLine,
  Share2,
  ShieldCheck,
  Users,
  Vault,
} from "lucide-react";
import { useEffect } from "react";
import { useAuth } from "../../lib/security/authStore";
import { useAppView, type StudioPage } from "../../lib/security/appView";
import AppHeader from "../shell/AppHeader";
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
import TeamsPage from "./pages/TeamsPage";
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
  { page: "teams", label: "Teams", icon: Users, group: "exchange" },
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
  teams: TeamsPage,
  lab: LabPage,
  activity: ActivityPage,
};

const GROUPS: NavItem["group"][] = ["overview", "keys", "videos", "exchange", "assurance"];

export default function SecurityStudio() {
  const { status, refresh } = useAuth();
  const page = useAppView((s) => s.page);
  const setPage = useAppView((s) => s.setPage);

  useEffect(() => {
    if (status === "loading") void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (status === "loading") {
    return (
      <div className="h-full flex flex-col">
        <AppHeader active="studio" />
        <div className="flex-1 flex items-center justify-center">
          <Spinner label="Contacting the local server..." />
        </div>
      </div>
    );
  }

  if (status === "anon") {
    return (
      <div className="h-full flex flex-col">
        <AppHeader active="studio" />
        <AuthGate />
      </div>
    );
  }

  const ActivePage = PAGES[page];

  return (
    <div className="h-full flex flex-col min-h-0">
      <AppHeader active="studio" />

      <div className="flex-1 flex min-h-0">
        {/* Side navigation ------------------------------------------- */}
        <nav
          aria-label="Secure Studio"
          className="w-[236px] shrink-0 border-r border-line bg-panel/50 overflow-y-auto py-5"
        >
          {GROUPS.map((group, index) => {
            const items = NAV.filter((item) => item.group === group);
            if (items.length === 0) return null;
            return (
              <div key={group} className={index === 0 ? "" : "mt-6"}>
                <p className="px-4 mb-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-text-dim/70">
                  {GROUP_LABELS[group]}
                </p>
                <ul className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const active = item.page === page;
                    return (
                      <li key={item.page}>
                        <button
                          type="button"
                          onClick={() => setPage(item.page)}
                          aria-current={active ? "page" : undefined}
                          className={`w-full flex items-center gap-2.5 h-[36px] px-4 text-[13px] text-left rounded-r-[8px] mr-2 transition-colors ${
                            active
                              ? "bg-accent/[0.10] text-text"
                              : "text-text-dim hover:text-text hover:bg-panel-raised/50"
                          }`}
                        >
                          <Icon
                            size={15}
                            className={active ? "text-accent shrink-0" : "shrink-0"}
                            aria-hidden="true"
                          />
                          <span className="truncate">{item.label}</span>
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
        <main className="flex-1 min-w-0 overflow-y-auto bg-canvas">
          <div className="px-6 sm:px-8 lg:px-10 py-8">
            <ActivePage />
          </div>
        </main>
      </div>
    </div>
  );
}
