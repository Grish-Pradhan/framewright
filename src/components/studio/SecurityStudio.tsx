/**
 * Security Studio — the security half of Framewright.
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
          <Spinner label="Contacting the local server…" />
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
          className="w-[212px] shrink-0 border-r border-line bg-panel overflow-y-auto py-3"
        >
          {GROUPS.map((group, index) => {
            const items = NAV.filter((item) => item.group === group);
            if (items.length === 0) return null;
            return (
              <div key={group} className={index === 0 ? "" : "mt-5"}>
                <p className="px-3 mb-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-text-dim/60">
                  {GROUP_LABELS[group]}
                </p>
                <ul>
                  {items.map((item) => {
                    const Icon = item.icon;
                    const active = item.page === page;
                    return (
                      <li key={item.page}>
                        <button
                          type="button"
                          onClick={() => setPage(item.page)}
                          aria-current={active ? "page" : undefined}
                          className={`w-full flex items-center gap-2 h-[30px] pl-[10px] pr-2 border-l-2 text-xs text-left transition-colors ${
                            active
                              ? "border-l-accent bg-accent/[0.08] text-text"
                              : "border-l-transparent text-text-dim hover:text-text hover:bg-panel-raised/60"
                          }`}
                        >
                          <Icon
                            size={14}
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
        <main className="flex-1 min-w-0 overflow-y-auto">
          <div className="px-5 sm:px-6 lg:px-8 py-5">
            <ActivePage />
          </div>
        </main>
      </div>
    </div>
  );
}
