/**
 * Top-level view switch: the classic Framewright editor and the Security
 * Studio are two modes of the same single-page app (no router dependency).
 * The store also tracks which Security Studio page is open so any page can
 * link to any other without prop drilling.
 */

import { create } from "zustand";

export type AppView = "editor" | "studio";

export type StudioPage =
  | "dashboard"
  | "vault"
  | "keys"
  | "certificates"
  | "sign"
  | "verify"
  | "encrypt"
  | "decrypt"
  | "sharing"
  | "channel"
  | "lab"
  | "activity";

interface AppState {
  view: AppView;
  page: StudioPage;
  setView(view: AppView): void;
  setPage(page: StudioPage): void;
}

export const useAppView = create<AppState>((set) => ({
  view: "editor",
  page: "dashboard",
  setView(view) {
    set({ view });
  },
  setPage(page) {
    set({ page, view: "studio" });
  },
}));
