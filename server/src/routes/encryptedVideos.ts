/**
 * Encrypted-video routes: send a package to a recipient, import an offline
 * package, list received/sent packages and stream stored packages.
 *
 * All trust decisions happen in `services/encryptedVideos.ts` (recipient
 * certificate validation, key-fingerprint binding, sender authentication,
 * replay registry) before a package is persisted.
 */

import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { assertPermission } from "../permissions";
import { get } from "../db";
import { upload } from "../middleware/upload";
import { badRequest } from "../errors";
import {
  deleteEncryptedVideo,
  encryptedPackageStream,
  getAccessibleEncryptedVideo,
  listEncryptedVideos,
  markDecrypted,
  readStoredManifest,
  storeEncryptedPackage,
} from "../services/encryptedVideos";
import type { EncryptedPackageManifest } from "../../../shared/encryption";

export const encryptedVideosRouter = Router();
encryptedVideosRouter.use(requireAuth);

/** `GET /api/encrypted-videos?side=received|sent` */
encryptedVideosRouter.get("/", (req, res, next) => {
  try {
    const side = req.query.side === "sent" ? "sent" : "received";
    res.json({ encryptedVideos: listEncryptedVideos(req.user!.id, side) });
  } catch (error) {
    next(error);
  }
});

/**
 * `POST /api/encrypted-videos` — upload a `.fwenc` package created in the
 * browser.  `mode=send` requires the caller to be the package sender.
 */
encryptedVideosRouter.post("/", upload.single("package"), async (req, res, next) => {
  try {
    if (!req.file) throw badRequest("Attach the encrypted package (.fwenc).");
    const mode = req.body?.mode === "import" ? "import" : "send";
    const recipientId = typeof req.body?.recipientId === "string" ? req.body.recipientId : undefined;

    const stored = await storeEncryptedPackage({
      userId: req.user!.id,
      recipientId,
      file: req.file,
      mode,
      ip: req.clientIp,
    });
    res.status(201).json({
      encryptedVideo: stored.record,
      senderAuthenticated: stored.senderAuthenticated,
      manifest: publicManifest(stored.manifest),
    });
  } catch (error) {
    next(error);
  }
});

/** Strips nothing secret — the manifest is designed to be public (the payload
 * is ciphertext) — but keeps the shape stable for clients. */
function publicManifest(manifest: EncryptedPackageManifest): Partial<EncryptedPackageManifest> {
  return {
    format: manifest.format,
    version: manifest.version,
    packageId: manifest.packageId,
    createdAt: manifest.createdAt,
    sender: manifest.sender,
    recipient: manifest.recipient,
    video: manifest.video,
    encryption: manifest.encryption,
    signature: manifest.signature,
  };
}

/** `GET /api/encrypted-videos/:id` — record + manifest (owner only). */
encryptedVideosRouter.get("/:id", async (req, res, next) => {
  try {
    const row = getAccessibleEncryptedVideo(req.params.id, req.user!.id);
    const manifest = await readStoredManifest(row);
    res.json({
      encryptedVideo: {
        id: row.id,
        senderId: row.sender_id,
        recipientId: row.recipient_id,
        originalFilename: row.original_filename,
        fileSize: row.file_size,
        sha256Hash: row.sha256_hash,
        packageId: row.package_id,
        encryptionAlgorithm: row.encryption_algorithm,
        status: row.status,
        createdAt: row.created_at,
        senderUsername: row.sender_username,
        recipientUsername: row.recipient_username,
      },
      manifest: publicManifest(manifest),
    });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/encrypted-videos/:id/package` — download the `.fwenc` file. */
encryptedVideosRouter.get("/:id/package", (req, res, next) => {
  try {
    assertPermission(req.user!.id, "encrypted_video", req.params.id, "download");
    const row = get<any>(`SELECT * FROM encrypted_videos WHERE id=?`, [req.params.id]);
    const { stream, name } = encryptedPackageStream(row);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    stream.on("error", () => res.destroy());
    stream.pipe(res);
  } catch (error) {
    next(error);
  }
});

/** `POST /api/encrypted-videos/:id/decrypted` — recipient attests decryption. */
encryptedVideosRouter.post("/:id/decrypted", (req, res, next) => {
  try {
    markDecrypted(req.params.id, req.user!.id, req.clientIp);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

/** `DELETE /api/encrypted-videos/:id` — delete a package (sender/recipient). */
encryptedVideosRouter.delete("/:id", async (req, res, next) => {
  try {
    await deleteEncryptedVideo(req.params.id, req.user!.id);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/encrypted-videos/inspect` — parse a package header only. */
encryptedVideosRouter.post("/inspect", upload.single("package"), async (req, res, next) => {
  try {
    if (!req.file) throw badRequest("Attach a package to inspect.");
    const { readPackageManifest } = await import("../services/encryptedVideos");
    const manifest = await readPackageManifest(req.file.path);
    const { rm } = await import("node:fs/promises");
    await rm(req.file.path, { force: true });
    res.json({ manifest: publicManifest(manifest) });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/encrypted-videos/:id/exists` — lightweight availability probe. */
encryptedVideosRouter.get("/:id/exists", (req, res, next) => {
  try {
    const row = getAccessibleEncryptedVideo(req.params.id, req.user!.id);
    res.json({ exists: true, packageId: row.package_id });
  } catch (error) {
    if (error && typeof error === "object" && "status" in error && (error as { status: number }).status === 404) {
      res.json({ exists: false });
      return;
    }
    next(error);
  }
});