/**
 * HTTP error type used to translate service failures into consistent JSON
 * responses without leaking stack traces to clients.
 */

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code ?? statusToCode(status);
    this.details = details;
  }
}

function statusToCode(status: number): string {
  switch (status) {
    case 400:
      return "bad_request";
    case 401:
      return "unauthenticated";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    case 413:
      return "payload_too_large";
    case 422:
      return "validation_error";
    case 429:
      return "rate_limited";
    default:
      return "server_error";
  }
}

export const badRequest = (message: string, details?: unknown) => new HttpError(400, message, "bad_request", details);
export const unauthorized = (message = "Authentication required.") => new HttpError(401, message, "unauthenticated");
export const forbidden = (message = "You do not have access to this resource.") =>
  new HttpError(403, message, "forbidden");
export const notFound = (message = "Resource not found.") => new HttpError(404, message, "not_found");
export const conflict = (message: string) => new HttpError(409, message, "conflict");
export const validationError = (message: string, details?: unknown) =>
  new HttpError(422, message, "validation_error", details);
