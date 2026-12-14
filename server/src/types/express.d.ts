/**
 * Express type augmentation: authenticated request context.
 */

import type { SessionUser } from "../auth";

declare module "express-serve-static-core" {
  interface Request {
    /** Set by `resolveSession` / required by `requireAuth`. */
    user?: SessionUser;
    /** Raw session token from the cookie (hashed before any DB access). */
    sessionToken?: string;
    /** Best-effort client IP for the audit log. */
    clientIp?: string;
  }
}

export {};
