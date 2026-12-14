/**
 * Authentication state for the Security Studio.
 *
 * The session itself lives in an `HttpOnly` cookie set by the server — this
 * store only mirrors *who* is signed in so the UI can react.  There is no
 * token in JavaScript, so an XSS cannot exfiltrate a session.
 */

import { create } from "zustand";
import { apiGet, apiPost, ApiError } from "./api";
import type { AuthSession, UserSummary } from "../../../shared/types";

interface AuthState {
  /** `loading` until the first `/auth/me` probe completes. */
  status: "loading" | "anon" | "authed";
  user: UserSummary | null;
  expiresAt: number | null;
  /** Last auth-related error, cleared on the next attempt. */
  error: string | null;
  busy: boolean;
  refresh(): Promise<void>;
  login(identifier: string, password: string): Promise<boolean>;
  register(username: string, email: string, password: string): Promise<boolean>;
  logout(): Promise<void>;
}

export const useAuth = create<AuthState>((set, get) => ({
  status: "loading",
  user: null,
  expiresAt: null,
  error: null,
  busy: false,

  async refresh() {
    try {
      const session = await apiGet<AuthSession>("/api/auth/me");
      set({ status: "authed", user: session.user, expiresAt: session.expiresAt, error: null });
    } catch (error) {
      const unauthorized = error instanceof ApiError && error.status === 401;
      set({ status: "anon", user: null, expiresAt: null, error: unauthorized ? null : describe(error) });
    }
  },

  async login(identifier, password) {
    set({ busy: true, error: null });
    try {
      const session = await apiPost<AuthSession>("/api/auth/login", { identifier, password });
      set({ status: "authed", user: session.user, expiresAt: session.expiresAt, busy: false });
      return true;
    } catch (error) {
      set({ error: describe(error), busy: false });
      return false;
    }
  },

  async register(username, email, password) {
    set({ busy: true, error: null });
    try {
      const session = await apiPost<AuthSession>("/api/auth/register", { username, email, password });
      set({ status: "authed", user: session.user, expiresAt: session.expiresAt, busy: false });
      return true;
    } catch (error) {
      set({ error: describe(error), busy: false });
      return false;
    }
  },

  async logout() {
    try {
      await apiPost<{ ok: true }>("/api/auth/logout");
    } catch {
      /* logging out locally is what matters */
    }
    set({ status: "anon", user: null, expiresAt: null, error: null });
    void get();
  },
}));

function describe(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong. Is the local server running (`npm run server`)?";
}
