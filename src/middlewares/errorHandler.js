import { env } from "../config/env.js";
import { sendError } from "../utils/apiResponse.js";

export class HttpError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = "HttpError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function notFound(req, res) {
  return sendError(res, 404, "NOT_FOUND", `Cannot ${req.method} ${req.originalUrl}`);
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    next(err);
    return;
  }

  const isJsonSyntaxError =
    err instanceof SyntaxError && err.status === 400 && "body" in err;

  if (isJsonSyntaxError) {
    sendError(res, 400, "INVALID_JSON", "Request body is not valid JSON");
    return;
  }

  if (err?.name === "CastError") {
    sendError(res, 400, "INVALID_ID", "Invalid identifier format");
    return;
  }

  if (err?.name === "ValidationError") {
    const message = Object.values(err.errors || {})
      .map((item) => item.message)
      .join("; ");
    sendError(res, 400, "VALIDATION_ERROR", message || "Validation failed");
    return;
  }

  const statusCode = Number.isInteger(err.statusCode) ? err.statusCode : 500;
  const code = typeof err.code === "string" && err.code ? err.code : "INTERNAL_ERROR";
  const message =
    statusCode >= 500 && env.NODE_ENV === "production"
      ? "Internal server error"
      : err.message || "Internal server error";

  if (statusCode >= 500) {
    console.error(`${req.method} ${req.originalUrl} ${code}: ${err.message}`);
  }

  sendError(res, statusCode, code, message);
}
