/**
 * Central error handling: turns known failures into consistent JSON and
 * prevents stack traces or internal paths from leaking to the client.
 */

import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { HttpError } from "../errors";
import { IS_PRODUCTION } from "../config";

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ error: { code: "not_found", message: `No route for ${req.method} ${req.path}` } });
}

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) return;

  if (error instanceof HttpError) {
    res.status(error.status).json({
      error: { code: error.code, message: error.message, details: error.details },
    });
    return;
  }

  if (error instanceof ZodError) {
    res.status(422).json({
      error: {
        code: "validation_error",
        message: "The submitted data is not valid.",
        details: error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
    return;
  }

  // multer / body-parser style errors carry `status` or `statusCode`.
  const withStatus = error as { status?: number; statusCode?: number; code?: string; message?: string };
  const status = withStatus?.status ?? withStatus?.statusCode;
  if (typeof status === "number" && status >= 400 && status < 500) {
    const message =
      withStatus.code === "LIMIT_FILE_SIZE"
        ? "The uploaded file is larger than the configured limit."
        : (withStatus.message ?? "The request could not be processed.");
    res.status(status).json({ error: { code: withStatus.code ?? "bad_request", message } });
    return;
  }

  console.error("[framewright] unhandled error:", error);
  res.status(500).json({
    error: {
      code: "server_error",
      message: IS_PRODUCTION
        ? "Something went wrong on the server."
        : `Internal error: ${error instanceof Error ? error.message : String(error)}`,
    },
  });
}
