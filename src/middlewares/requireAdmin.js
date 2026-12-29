import { HttpError } from "./errorHandler.js";

/**
 * Ensures the authenticated user has the `admin` role.
 */
export function requireAdmin(req, _res, next) {
  if (!req.user) {
    next(new HttpError(401, "UNAUTHORIZED", "Authentication required"));
    return;
  }

  if (req.user.role !== "admin") {
    next(new HttpError(403, "FORBIDDEN", "Admin access required"));
    return;
  }

  next();
}
