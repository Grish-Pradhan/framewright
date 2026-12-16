/**
 * Signed-video routes: store a signed package (after server-side verification)
 * and perform standalone verification against an uploaded file.
 */

import { all, get } from "../db";
import { Router } from "express";
import fsp from "node:fs/promises";
import path from "node:path";
import { requireAuth } from "../middleware/auth";
import { assertPermission } from "../permissions";
import { upload } from "../middleware/upload";
import { badRequest, notFound } from "../errors";
import {
  deleteSignedVideo,
  getOwnedSignedVideo,
  listSignedVideos,
  signedVideoStream,
  storeSignedVideo,
  toSignedRecord,
  verifySignedVideo,
} from "../services/signedVideos";
import { PATHS } from "../config";
import type { SignatureVerificationResult } from "../../../shared/types";

export const signedVideosRouter = Router();
signedVideosRouter.use(requireAuth);

/** `GET /api/signed-videos` — my signed videos. */
signedVideosRouter.get("/", (req, res, next) => {
  try {
    res.json({ signedVideos: listSignedVideos(req.user!.id) });
  } catch (error) {
    next(error);
  }
});

/**
 * `POST /api/signed-videos` — upload video + `.fwsig` package.
 * The package is fully verified server-side (re-hash, ECDSA, certificate
 * chain/expiry/revocation, ownership binding, replay registry) before anything
 * is stored.
 */
signedVideosRouter.post("/", upload.fields([
  { name: "video", maxCount: 1 },
  { name: "signature", maxCount: 1 },
]), async (req, res, next) => {
  try {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const video = files?.video?.[0];
    const signature = files?.signature?.[0];
    if (!video) throw badRequest("Attach the video file to sign.");
    if (!signature) throw badRequest("Attach the signature package (.fwsig).");

    const packageText = await fsp.readFile(signature.path, "utf8");
    const projectId = typeof req.body?.projectId === "string" ? req.body.projectId : null;

    try {
      const stored = await storeSignedVideo({
        userId: req.user!.id,
        projectId,
        video,
        packageText,
        ip: req.clientIp,
      });
      res.status(201).json({
        signedVideo: stored.record,
        verification: stored.verification,
      });
    } catch (error) {
      await fsp.rm(signature.path, { force: true });
      throw error;
    }
  } catch (error) {
    next(error);
  }
});

/**
 * `POST /api/verification` — verify a video + package *without* storing them.
 * Used by the Verify Video page for files the user just wants to check.
 */
signedVideosRouter.post("/verify", upload.fields([
  { name: "video", maxCount: 1 },
  { name: "signature", maxCount: 1 },
]), async (req, res, next) => {
  let videoPath: string | null = null;
  let signaturePath: string | null = null;
  try {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const video = files?.video?.[0];
    const signature = files?.signature?.[0];
    if (!video) throw badRequest("Attach the video file to verify.");
    if (!signature) throw badRequest("Attach the signature package (.fwsig).");
    videoPath = video.path;
    signaturePath = signature.path;

    const packageText = await fsp.readFile(signature.path, "utf8");
    const result: SignatureVerificationResult = await verifySignedVideo({
      userId: req.user!.id,
      videoPath: video.path,
      packageText,
      ip: req.clientIp,
    });
    res.json({ verification: result });
  } catch (error) {
    next(error);
  } finally {
    if (videoPath) void fsp.rm(videoPath, { force: true });
    if (signaturePath) void fsp.rm(signaturePath, { force: true });
  }
});

/** `GET /api/signed-videos/history` — recent verification attempts. */
signedVideosRouter.get("/history", (req, res, next) => {
  try {
    const rows = all<{
      id: string;
      package_id: string | null;
      video_sha256: string | null;
      result: "valid" | "invalid";
      reason: string | null;
      checked_at: number;
    }>(
      `SELECT id, package_id, video_sha256, result, reason, checked_at
         FROM verification_events WHERE user_id = ? ORDER BY checked_at DESC LIMIT 50`,
      [req.user!.id]
    );
    res.json({
      history: rows.map((row) => ({
        id: row.id,
        packageId: row.package_id,
        videoSha256: row.video_sha256,
        result: row.result,
        reason: row.reason,
        checkedAt: row.checked_at,
      })),
    });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/signed-videos/:id` — one record. */
signedVideosRouter.get("/:id", (req, res, next) => {
  try {
    assertPermission(req.user!.id, "signed_video", req.params.id, "view");
    const row = get<any>(`SELECT * FROM signed_videos WHERE id=?`, [req.params.id]);
    res.json({ signedVideo: toSignedRecord(row) });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/signed-videos/:id/video` — stream the stored video (owner only). */
signedVideosRouter.get("/:id/video", (req, res, next) => {
  try {
    assertPermission(req.user!.id, "signed_video", req.params.id, "download");
    const row = get<any>(`SELECT * FROM signed_videos WHERE id=?`, [req.params.id]);
    const { stream, name } = signedVideoStream(row, "video");
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    res.setHeader("Content-Length", String(row.file_size));
    stream.on("error", () => res.destroy());
    stream.pipe(res);
  } catch (error) {
    next(error);
  }
});

/** `GET /api/signed-videos/:id/signature` — download the `.fwsig` package. */
signedVideosRouter.get("/:id/signature", (req, res, next) => {
  try {
    assertPermission(req.user!.id, "signed_video", req.params.id, "verify");
    const row = get<any>(`SELECT * FROM signed_videos WHERE id=?`, [req.params.id]);
    const { stream, name } = signedVideoStream(row, "signature");
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    stream.on("error", () => res.destroy());
    stream.pipe(res);
  } catch (error) {
    next(error);
  }
});

/** `GET /api/signed-videos/:id/verify` — re-verify a stored video from disk. */
signedVideosRouter.get("/:id/verify", async (req, res, next) => {
  try {
    const row = getOwnedSignedVideo(req.params.id, req.user!.id);
    const packageText = await fsp.readFile(
      path.join(PATHS.storage, ...row.signature_path.split("/")),
      "utf8"
    );
    const result = await verifySignedVideo({
      userId: req.user!.id,
      videoPath: path.join(PATHS.storage, ...row.file_path.split("/")),
      packageText,
      ip: req.clientIp,
    });
    res.json({ verification: result });
  } catch (error) {
    next(error);
  }
});

/** `DELETE /api/signed-videos/:id` — remove a signed video. */
signedVideosRouter.delete("/:id", async (req, res, next) => {
  try {
    await deleteSignedVideo(req.params.id, req.user!.id);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/signed-videos/by-package/:packageId` — lookup by package id. */
signedVideosRouter.get("/by-package/:packageId", (req, res, next) => {
  try {
    const row = get<{ id: string }>(
      "SELECT id FROM signed_videos WHERE package_id = ? AND user_id = ?",
      [req.params.packageId, req.user!.id]
    );
    if (!row) throw notFound("No signed video with that package id.");
    res.json({ signedVideo: toSignedRecord(getOwnedSignedVideo(row.id, req.user!.id)) });
  } catch (error) {
    next(error);
  }
});