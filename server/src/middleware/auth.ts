/**
 * Authentication, CSRF and rate-limiting middleware.
 */

import type { NextFunction, Request, Response } from "express";
import { validateSession, type SessionUser } from "../auth";
import { SESSION_COOKIE, ALLOWED_ORIGINS, PORT, PUBLIC_ORIGIN, IS_PRODUCTION } from "../config";
import { forbidden, unauthorized } from "../errors";

/** Populates `req.user` when a valid session cookie is present. */
export function resolveSession(req: Request, _res: Response, next: NextFunction): void {
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  const token = cookies?.[SESSION_COOKIE];
  req.sessionToken = token;
  req.user = validateSession(token) ?? undefined;
  next();
}

/** Rejects unauthenticated requests with 401. */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(unauthorized("Sign in to continue."));
    return;
  }
  next();
}

/** Requires one of the listed usernames (used by admin/demo endpoints). */
export function requireUser(...usernames: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(unauthorized());
      return;
    }
    if (usernames.length > 0 && !usernames.includes(req.user.username)) {
      next(forbidden("This action is restricted."));
      return;
    }
    next();
  };
}

function originAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (PUBLIC_ORIGIN && origin === PUBLIC_ORIGIN) return true;
  try {
    const parsed = new URL(origin);
    const isLocal =
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "[::1]" ||
      parsed.hostname === "::1";
    if (isLocal && ALLOWED_ORIGINS.some((allowed) => new URL(allowed).port === parsed.port)) return true;

    // Allow LAN access when the app is explicitly bound for network use.
    // This keeps the guard meaningful (same-port) while supporting "run server, open from another PC".
    const port = parsed.port ? Number(parsed.port) : (parsed.protocol === "https:" ? 443 : 80);
    const allowedPorts = new Set<number>([PORT, 5173]);
    for (const a of ALLOWED_ORIGINS) {
      try { const p = new URL(a).port; if (p) allowedPorts.add(Number(p)); } catch {}
    }
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && allowedPorts.has(port)) {
      // In production require explicit PUBLIC_ORIGIN; in dev/local allow LAN hosts.
      return !IS_PRODUCTION || !!PUBLIC_ORIGIN;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Same-origin guard for state-changing requests.
 *
 * The session cookie is `SameSite=Strict`, so a browser will not attach it to a
 * cross-site request in the first place; this check is defence in depth against
 * a browser/plugin bug or a misconfigured proxy.  Requests without an Origin
 * header (curl, tests, server-to-server) are allowed — they still need the
 * session cookie.
 */
export function sameOriginGuard(req: Request, _res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    next();
    return;
  }
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  let candidate = origin;
  if (!candidate && referer) {
    try {
      candidate = new URL(referer).origin;
    } catch {
      candidate = undefined;
    }
  }
  if (candidate && !originAllowed(candidate)) {
    next(forbidden("Cross-origin request blocked."));
    return;
  }
  next();
}

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/**
 * Fixed-window in-memory rate limiter.
 * Local single-user application, so an in-memory map is sufficient (and avoids
 * another dependency); buckets are pruned opportunistically.
 */
export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  if (buckets.size > 5000) {
    for (const [k, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(k);
    }
  }
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

/** Clears rate-limit state (tests). */
export function resetRateLimits(): void {
  buckets.clear();
}
