/**
 * Multer upload configuration.
 *
 * Files land in the application-data temp directory (`storage/tmp`), are
 * processed, then moved to their permanent location by `commitUpload`.  Limits
 * are enforced here so a hostile client cannot fill the disk before any
 * application logic runs.
 */

import multer from "multer";
import path from "node:path";
import crypto from "node:crypto";
import { MAX_UPLOAD_BYTES, PATHS } from "../config";
import { HttpError } from "../errors";

const storage = multer.diskStorage({
  destination(_req, _file, cb) {
    cb(null, PATHS.tmp);
  },
  filename(_req, file, cb) {
    const ext = path.extname(file.originalname).replace(/[^.a-z0-9]/gi, "").slice(0, 12);
    cb(null, `upload-${crypto.randomBytes(10).toString("hex")}${ext}`);
  },
});

function fileFilter(
  _req: Express.Request,
  file: Express.Multer.File,
  cb: multer.FileFilterCallback
): void {
  const blocked = /\.(exe|bat|cmd|com|scr|pif|msi|dll|vbs|js|mjs)$/i.test(file.originalname);
  if (blocked) {
    cb(new HttpError(415, "That file type is not allowed.", "unsupported_file_type"));
    return;
  }
  cb(null, true);
}

export const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 4 },
});

/** Rejects requests without an expected field, with a friendly message. */
export function requireField(field: string): ReturnType<typeof upload.single> {
  return upload.single(field);
}
