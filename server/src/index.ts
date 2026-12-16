/**
 * Framewright Secure Studio — API server entry point.
 *
 * Responsibilities:
 *  - apply pending SQLite migrations and initialise the local CA at boot,
 *  - expose the JSON API under `/api`,
 *  - optionally serve the built frontend (`dist/`) so the whole application
 *    runs from a single local process with no external services,
 *  - enforce baseline security headers, CORS, session resolution and
 *    consistent error responses.
 *
 * Run with `npm run server` (tsx, no build step) or `npm start`.
 */

import "reflect-metadata"; // required before any @peculiar/x509 import
import express from "express";
import cookieParser from "cookie-parser";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import https from "node:https";
import {
  ALLOWED_ORIGINS,
  HOST,
  IS_PRODUCTION,
  NODE_ENV,
  PATHS,
  PORT,
  PUBLIC_ORIGIN,
  REPO_ROOT,
  TLS_CERT_PATH,
  TLS_KEY_PATH,
  TRUST_PROXY,
  initConfig,
} from "./config";
import { migrate } from "./migrate";
import { purgeExpiredSessions } from "./auth";
import { refreshExpiredCertificates } from "./certificates/issue";
import { ensureLocalCa } from "./certificates/ca";
import { rateLimit, requireAuth, resolveSession, sameOriginGuard } from "./middleware/auth";
import { errorHandler, notFoundHandler } from "./middleware/errors";

import { authRouter } from "./routes/auth";
import { keysRouter } from "./routes/keys";
import { certificatesRouter } from "./routes/certificates";
import { signedVideosRouter } from "./routes/signedVideos";
import { encryptedVideosRouter } from "./routes/encryptedVideos";
import { channelsRouter } from "./routes/channels";
import { recipientsRouter } from "./routes/recipients";
import { dashboardRouter, auditRouter } from "./routes/dashboard";
import { projectsRouter } from "./routes/projects";
import { labRouter } from "./routes/lab";
import { teamsRouter } from "./routes/teams";
import { invitationsRouter } from "./routes/invitations";
import { shareLinksRouter } from "./routes/shareLinks";
import { resourcePermissionsRouter } from "./routes/resourcePermissions";

export function createApp(): express.Express {
  initConfig();

  const app = express();
  // Trust proxy only when explicitly configured (needed for secure cookies behind HTTPS proxy).
  app.set("trust proxy", TRUST_PROXY ? 1 : false);
  app.disable("x-powered-by");

  // --- Baseline security headers ------------------------------------------
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Permissions-Policy",
      "geolocation=(), microphone=(), camera=(), payment=(), usb=()"
    );
    next();
  });

  // --- CORS (credentials allowed only for known/trusted origins) -------------
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const isLanDevOrigin =
      !IS_PRODUCTION &&
      typeof origin === "string" &&
      /^https?:\/\/([a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(:\d+)?$/.test(origin);
    const allowed =
      origin && (ALLOWED_ORIGINS.includes(origin) || origin === PUBLIC_ORIGIN || isLanDevOrigin);
    if (allowed) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(cookieParser());
  app.use(
    express.json({
      limit: "4mb",
      // Large manifests/keys are JSON, but raw bodies never are.
      type: ["application/json"],
    })
  );

  // --- Per-request context --------------------------------------------------
  app.use((req, _res, next) => {
    req.clientIp = req.ip ?? undefined;
    next();
  });
  app.use(resolveSession);
  app.use(sameOriginGuard);

  // --- API ------------------------------------------------------------------
  const api = express.Router();

  // Coarse global rate limit for all API traffic.
  api.use((req, res, next) => {
    if (!rateLimit(`global:${req.clientIp ?? "local"}`, 600, 60_000)) {
      res.status(429).json({
        error: { code: "rate_limited", message: "Too many requests. Slow down." },
      });
      return;
    }
    next();
  });

  api.use("/auth", authRouter);
  api.use("/keys", keysRouter);
  api.use("/certificates", certificatesRouter);
  api.use("/signed-videos", signedVideosRouter);
  api.use("/encrypted-videos", encryptedVideosRouter);
  api.use("/channels", channelsRouter);
  api.use("/recipients", recipientsRouter);
  api.use("/dashboard", dashboardRouter);
  api.use("/audit", auditRouter);
  api.use("/projects", projectsRouter);
  api.use("/lab", labRouter);
  api.use("/teams", teamsRouter);
  api.use("/invitations", invitationsRouter);
  api.use("/share-links", shareLinksRouter);
  api.use("/resources", resourcePermissionsRouter);

  // Lightweight health probe (also used by the dev proxy sanity check).
  api.get("/health", (_req, res) => {
    res.json({ ok: true, service: "framewright-secure-studio", env: NODE_ENV });
  });

  app.use("/api", api);
  app.use("/api", notFoundHandler);

  // --- Static frontend (production / single-process mode) -------------------
  const distIndex = path.join(PATHS.dist, "index.html");
  if (fs.existsSync(distIndex)) {
    app.use(
      express.static(PATHS.dist, {
        index: false,
        maxAge: IS_PRODUCTION ? "1h" : 0,
        setHeaders(res, filePath) {
          if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
        },
      })
    );
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(distIndex);
    });
  } else {
    app.get("/", (_req, res) => {
      res
        .status(200)
        .type("text/plain")
        .send(
          "Framewright Secure Studio API is running.\n" +
            "The frontend dev server is on http://localhost:5173 (npm run dev).\n" +
            "Run `npm run build` to serve the built UI from this process.\n"
        );
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

/** Starts the server (used by `npm run server` and tests). */
export async function start(): Promise<{ app: express.Express; close: () => Promise<void> }> {
  initConfig();

  console.log("[framewright] applying database migrations…");
  const migration = migrate();
  for (const version of migration.applied) console.log(`[framewright] applied ${version}`);
  for (const warning of migration.warnings) console.warn(`[framewright] ${warning}`);

  console.log("[framewright] initialising the local certificate authority…");
  const ca = await ensureLocalCa();
  console.log(`[framewright] local CA ready (fingerprint ${ca.fingerprint.slice(0, 24)}…)`);

  const expired = refreshExpiredCertificates();
  if (expired > 0) console.log(`[framewright] marked ${expired} expired certificate(s).`);

  const app = createApp();

  const tlsEnabled = Boolean(TLS_CERT_PATH && TLS_KEY_PATH);
  const onListen = () => {
    const scheme = tlsEnabled ? "https" : "http";
    console.log(`[framewright] listening on ${scheme}://${HOST}:${PORT}`);
    if (HOST === "0.0.0.0" || HOST === "::") {
      const nets = os.networkInterfaces();
      for (const entries of Object.values(nets)) {
        for (const net of entries ?? []) {
          if (net.family === "IPv4" && !net.internal) {
            console.log(`[framewright] LAN access: ${scheme}://${net.address}:${PORT}`);
          }
        }
      }
    }
    console.log(`[framewright] data directory: ${PATHS.data}`);
    if (!fs.existsSync(path.join(PATHS.dist, "index.html"))) {
      console.log("[framewright] frontend not built - run `npm run dev` for the UI on :5173.");
    }
  };
  const server = tlsEnabled
    ? https.createServer({ cert: fs.readFileSync(TLS_CERT_PATH!), key: fs.readFileSync(TLS_KEY_PATH!) }, app).listen(PORT, HOST, onListen)
    : app.listen(PORT, HOST, onListen);

  // Periodic housekeeping: expired sessions and certificate status refresh.
  const housekeeping = setInterval(
    () => {
      try {
        const sessions = purgeExpiredSessions();
        const certificates = refreshExpiredCertificates();
        if (sessions || certificates) {
          console.log(
            `[framewright] housekeeping: ${sessions} session(s), ${certificates} certificate(s) updated.`
          );
        }
      } catch (error) {
        console.error("[framewright] housekeeping failed:", error);
      }
    },
    15 * 60_000
  );
  housekeeping.unref();

  const close = async (): Promise<void> => {
    clearInterval(housekeeping);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { app, close };
}

// Run directly (not imported by tests).
const isDirectRun = process.argv[1] && /(?:index|server)\.(?:ts|js|mjs)$/.test(process.argv[1]);
if (isDirectRun) {
  start().catch((error) => {
    console.error("[framewright] failed to start:", error);
    process.exit(1);
  });

  const shutdown = () => {
    console.log("\n[framewright] shutting down…");
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

export { requireAuth };
