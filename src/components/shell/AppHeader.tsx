/**
 * Application header shared by the workspace dashboard and the Security
 * Studio.  The editor keeps its own editor-specific top bar.
 *
 * 48 px tall, one row: brand · primary destinations · session state.  There is
 * exactly one filled control in the row (sign in), so the eye always knows
 * where the primary action is.
 */

import { LayoutGrid, LogOut, ShieldCheck } from "lucide-react";
import { useAuth } from "../../lib/security/authStore";
import { useAppView } from "../../lib/security/appView";
import logo from "../../../logo.png";

type Destination = "home" | "studio" | "editor";

export default function AppHeader({ active }: { active: Destination }) {
  const { status, user, logout } = useAuth();
  const setView = useAppView((s) => s.setView);

  const item = (destination: Destination, label: string) => {
    const isActive = active === destination;
    return (
      <button
        key={destination}
        type="button"
        onClick={() => setView(destination)}
        aria-current={isActive ? "page" : undefined}
        className={`h-8 px-3 rounded text-[13px] font-medium transition-colors ${
          isActive ? "bg-panel-raised text-text" : "text-text-dim hover:text-text hover:bg-panel-raised/60"
        }`}
      >
        {label}
      </button>
    );
  };

  return (
    <header className="h-[52px] shrink-0 flex items-center justify-between gap-4 px-4 border-b border-line bg-panel">
      <div className="flex items-center gap-4 min-w-0">
        <button
          type="button"
          onClick={() => setView("home")}
          className="flex items-center gap-2.5 shrink-0 rounded-sm"
          title="Framewright — projects"
        >
          <span className="relative w-8 h-8 rounded bg-black overflow-hidden flex items-center justify-center">
            <img
              src={logo}
              alt=""
              className="absolute max-w-none w-[88px] h-[88px] left-[-27px] top-[-22px]"
            />
          </span>
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-text hidden sm:inline">
            Framewright
          </span>
        </button>

        <span className="w-px h-5 bg-line hidden sm:block" aria-hidden="true" />

        <nav aria-label="Sections" className="flex items-center gap-1">
          {item("home", "Projects")}
          {item("studio", "Secure Studio")}
          {item("editor", "Editor")}
        </nav>
      </div>

      <div className="flex items-center gap-2 min-w-0">
        {status === "authed" && user ? (
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[13px] text-text-dim hidden md:inline truncate max-w-[180px]">
              {user.username}
            </span>
            <span className="w-px h-4 bg-line hidden md:block" aria-hidden="true" />
            <button
              type="button"
              onClick={() => void logout()}
              className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded text-[13px] text-text-dim hover:text-text hover:bg-panel-raised transition-colors"
              title="Sign out of the Secure Studio"
            >
              <LogOut size={14} aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        ) : status === "anon" ? (
          <button
            type="button"
            onClick={() => setView("studio")}
            className="h-8 px-3 inline-flex items-center gap-1.5 rounded text-[13px] font-medium bg-accent-strong text-white hover:bg-[#3572dc] transition-colors"
            title="Sign in to the Secure Studio"
          >
            <ShieldCheck size={14} aria-hidden="true" />
            Sign in
          </button>
        ) : (
          <span className="flex items-center gap-2 text-[13px] text-text-dim">
            <span className="w-1.5 h-1.5 rounded-full bg-text-dim/50" aria-hidden="true" />
            Checking session…
          </span>
        )}

        {active !== "home" ? (
          <button
            type="button"
            onClick={() => setView("home")}
            className="h-7 w-7 inline-flex items-center justify-center rounded-sm text-text-dim hover:text-text hover:bg-panel-raised transition-colors"
            title="All projects"
          >
            <LayoutGrid size={14} aria-hidden="true" />
            <span className="sr-only">All projects</span>
          </button>
        ) : null}
      </div>
    </header>
  );
}
