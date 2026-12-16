/**
 * Top-level view switch: the Framewright Dashboard (the app's landing page),
 * the classic timeline editor, and the Security Studio are three modes of the
 * same single-page app (no router dependency).
 *
 * `home` is the global dashboard — it works signed-out and is the first
 * screen the user sees.  The store also tracks which Security Studio page is
 * open so any studio page can link to any other without prop drilling.
 */

import { create } from "zustand";

export type AppView = "home" | "editor" | "studio";

export type StudioPage =
  | "vault"
  | "keys"
  | "certificates"
  | "sign"
  | "verify"
  | "encrypt"
  | "decrypt"
  | "sharing"
  | "channel"
  | "teams"
  | "lab"
  | "activity";

interface AppState {
  view: AppView;
  page: StudioPage;
  setView(view: AppView): void;
  setPage(page: StudioPage): void;
}

export const useAppView = create<AppState>((set) => ({
  view: "home",
  page: "vault",
  setView(view) {
    set({ view });
  },
  setPage(page) {
    set({ page, view: "studio" });
  },
}));
