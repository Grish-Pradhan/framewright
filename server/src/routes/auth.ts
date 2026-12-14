/**
 * Authentication routes: register, login, logout, current user.
 */

import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { get, run, transaction } from "../db";
import { createSession, destroySession, hashPassword, verifyPassword } from "../auth";
import { ALLOWED_ORIGINS, IS_PRODUCTION, SESSION_COOKIE, SESSION_TTL_MS } from "../config";
import { badRequest, conflict, unauthorized } from "../errors";
import { audit } from "../audit";
import { rateLimit, requireAuth } from "../middleware/auth";
import type { AuthSession, UserSummary } from "../../../shared/types";

export const authRouter = Router();

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, "Username must be at least 3 characters.")
    .max(32, "Username must be at most 32 characters.")
    .regex(/^[a-zA-Z0-9_-]+$/, "Username may only contain letters, numbers, hyphen and underscore."),
  email: z.string().trim().email("Enter a valid email address.").max(254),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(200, "Password must be at most 200 characters."),
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1, "Enter your username or email.").max(254),
  password: z.string().min(1, "Enter your password.").max(200),
});

function toSummary(row: { id: string; username: string; email: string; created_at: number }): UserSummary {
  return { id: row.id, username: row.username, email: row.email, createdAt: row.created_at };
}

function setSessionCookie(res: Parameters<typeof audit> extends never ? never : any, token: string, expiresAt: number): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: IS_PRODUCTION && process.env.FRAMEWRIGHT_SECURE_COOKIES === "true",
    path: "/",
    maxAge: Math.max(0, expiresAt - Date.now()),
  });
}

/** `POST /api/auth/register` — creates an account and signs it in. */
authRouter.post("/register", async (req, res, next) => {
  try {
    const ip = req.ip ?? null;
    if (!rateLimit(`register:${ip ?? "unknown"}`, 20, 10 * 60_000)) {
      throw badRequest("Too many registration attempts. Try again in a few minutes.");
    }

    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const { username, email, password } = parsed.data;

    const existing = get<{ id: string }>(
      "SELECT id FROM users WHERE username = ? OR email = ?",
      [username, email]
    );
    if (existing) throw conflict("That username or email is already registered.");

    const passwordHash = await hashPassword(password);
    const now = Date.now();
    const id = randomUUID();

    transaction(() => {
      run(
        "INSERT INTO users (id, username, email, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        [id, username, email, passwordHash, now, now]
      );
    });

    const session = createSession(id, req.headers["user-agent"]);
    setSessionCookie(res, session.token, session.expiresAt);

    audit({ userId: id, action: "auth.register", resourceType: "user", resourceId: id, result: "success", ip });

    const body: AuthSession = {
      user: { id, username, email, createdAt: now },
      expiresAt: session.expiresAt,
    };
    res.status(201).json(body);
  } catch (error) {
    next(error);
  }
});

/** `POST /api/auth/login` — verifies credentials and opens a session. */
authRouter.post("/login", async (req, res, next) => {
  try {
    const ip = req.ip ?? null;
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const { identifier, password } = parsed.data;

    if (!rateLimit(`login:${ip ?? "unknown"}`, 15, 10 * 60_000)) {
      throw badRequest("Too many sign-in attempts. Try again in a few minutes.");
    }

    const row = get<{ id: string; username: string; email: string; password_hash: string; created_at: number }>(
      "SELECT id, username, email, password_hash, created_at FROM users WHERE username = ? OR email = ?",
      [identifier, identifier]
    );

    // Constant-ish time: always run a hash even when the user does not exist.
    const stored = row?.password_hash ?? "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    const valid = await verifyPassword(password, stored);

    if (!row || !valid) {
      audit({
        userId: row?.id ?? null,
        action: "auth.login",
        resourceType: "user",
        resourceId: row?.id ?? null,
        result: "failure",
        details: `Failed sign-in for "${identifier.slice(0, 64)}"`,
        ip,
      });
      throw unauthorized("Incorrect username or password.");
    }

    const session = createSession(row.id, req.headers["user-agent"]);
    setSessionCookie(res, session.token, session.expiresAt);

    audit({ userId: row.id, action: "auth.login", resourceType: "user", resourceId: row.id, result: "success", ip });

    const body: AuthSession = {
      user: { id: row.id, username: row.username, email: row.email, createdAt: row.created_at },
      expiresAt: session.expiresAt,
    };
    res.json(body);
  } catch (error) {
    next(error);
  }
});

/** `POST /api/auth/logout` — destroys the current session. */
authRouter.post("/logout", (req, res, next) => {
  try {
    destroySession(req.sessionToken);
    res.clearCookie(SESSION_COOKIE, { path: "/" });
    if (req.user) {
      audit({ userId: req.user.id, action: "auth.logout", resourceType: "user", resourceId: req.user.id, result: "success" });
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/auth/me` — returns the authenticated user, if any. */
authRouter.get("/me", requireAuth, (req, res) => {
  const user = req.user!;
  const body: AuthSession = {
    user: { id: user.id, username: user.username, email: user.email, createdAt: user.createdAt },
    expiresAt: user.expiresAt,
  };
  res.json(body);
});

/** `GET /api/auth/config` — non-sensitive client configuration. */
authRouter.get("/config", (_req, res) => {
  res.json({
    allowedOrigins: ALLOWED_ORIGINS,
    sessionTtlMs: SESSION_TTL_MS,
    registrationEnabled: true,
  });
});
