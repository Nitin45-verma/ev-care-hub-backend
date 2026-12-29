import crypto from "node:crypto";
import { HttpError } from "./errorHandler.js";

function timingSafeEqualString(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Double-submit CSRF check: requires `X-CSRF-Token` header to match `csrfToken` cookie.
 */
export function requireCsrf(req, _res, next) {
  const cookieToken = req.cookies?.csrfToken;
  const headerToken = req.get("X-CSRF-Token");

  if (
    typeof cookieToken !== "string" ||
    typeof headerToken !== "string" ||
    cookieToken.length === 0 ||
    headerToken.length === 0 ||
    !timingSafeEqualString(cookieToken, headerToken)
  ) {
    next(new HttpError(403, "CSRF_INVALID", "Invalid or missing CSRF token"));
    return;
  }

  next();
}
