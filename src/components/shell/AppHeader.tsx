/**
 * Shared app nav (dashboard / studio). Editor keeps its own TopBar.
 * Visual language: warm dark, Bricolage Grotesque wordmark, yellow CTA.
 */

import { LogOut } from "lucide-react";
import { useAuth } from "../../lib/security/authStore";
import { useAppView } from "../../lib/security/appView";
import logo from "../../../logo.png";

type Destination = "home" | "studio" | "editor";

export default function AppHeader({ active }: { active: Destination }) {
  const { status, user, logout } = useAuth();
  const setView = useAppView((s) => s.setView);

  const link = (destination: Destination, label: string) => {
    const isActive = active === destination;
    const guarded = destination === "editor" && status !== "authed" ? "studio" : destination;
    return (
      <button
        key={destination}
        type="button"
        onClick={() => setView(guarded)}
        aria-current={isActive ? "page" : undefined}
        className={`text-[14px] transition-colors ${
          isActive ? "text-text" : "text-text-dim hover:text-text"
        }`}
      >
        {label}
      </button>
    );
  };

  return (
    <header className="shrink-0 border-b border-line/60 bg-canvas/95">
      <div className="mx-auto max-w-[1312px] px-6 lg:px-10 h-[68px] flex items-center justify-between gap-6">
        <div className="flex items-center gap-8 min-w-0">
          <button
            type="button"
            onClick={() => setView("home")}
            className="flex items-center gap-2.5 shrink-0"
            title="Framewright home"
          >
            <span className="relative w-8 h-8 rounded-[6px] bg-[#0a0a0a] overflow-hidden flex items-center justify-center border border-line">
              <img src={logo} alt="" className="absolute max-w-none w-[86px] h-[86px] left-[-27px] top-[-22px]" />
            </span>
            <span className="font-display text-[21px] font-bold tracking-[-0.02em] text-text">
              Framewright
            </span>
          </button>

          <nav aria-label="Primary" className="hidden md:flex items-center gap-6">
            {link("home", "Projects")}
            {link("studio", "Secure Studio")}
            {link("editor", "Editor")}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {status === "authed" && user ? (
            <>
              <span className="hidden sm:inline text-[13px] text-text-dim truncate max-w-[160px]">{user.username}</span>
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex items-center gap-2 h-9 px-3 rounded-full text-[13px] text-text-dim hover:text-text transition-colors"
                title="Sign out"
              >
                <LogOut size={14} aria-hidden="true" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setView("studio")}
              className="text-[14px] text-text-dim hover:text-text transition-colors px-1"
            >
              Sign in
            </button>
          )}
          <button
            type="button"
            onClick={() => setView(status === "authed" ? "editor" : "studio")}
            className="inline-flex items-center h-9 px-5 rounded-full bg-accent text-[#0e0f11] text-[14px] font-semibold hover:bg-[#f0b72e] transition-colors"
          >
            Open editor
          </button>
        </div>
      </div>
    </header>
  );
}
