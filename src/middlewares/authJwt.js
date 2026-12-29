import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { HttpError } from "./errorHandler.js";

/**
 * Verifies the Bearer access JWT and attaches `{ id, role }` to `req.user`.
 */
export function authJwt(req, _res, next) {
  const authHeader = req.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    next(new HttpError(401, "UNAUTHORIZED", "Authentication required"));
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    next(new HttpError(401, "UNAUTHORIZED", "Authentication required"));
    return;
  }

  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET);
    if (!payload || typeof payload.sub !== "string" || typeof payload.role !== "string") {
      next(new HttpError(401, "UNAUTHORIZED", "Invalid access token"));
      return;
    }

    req.user = {
      id: payload.sub,
      role: payload.role,
    };
    next();
  } catch {
    next(new HttpError(401, "UNAUTHORIZED", "Invalid or expired access token"));
  }
}
