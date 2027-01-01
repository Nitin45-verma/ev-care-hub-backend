import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

const ACCESS_TOKEN_TTL = "15m";
const REFRESH_TOKEN_TTL = "7d";
const REFRESH_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

export function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function cookieSecurityOptions() {
  const isProd = env.NODE_ENV === "production";
  // Same-origin /api rewrite on Vercel lets us keep SameSite=Lax with Secure in production.
  return {
    sameSite: "lax",
    secure: isProd,
  };
}

export function setAuthCookies(res, refreshToken, csrfToken) {
  const security = cookieSecurityOptions();

  res.cookie("refreshToken", refreshToken, {
    httpOnly: true,
    ...security,
    path: "/api/auth",
    maxAge: REFRESH_COOKIE_MAX_AGE,
  });

  res.cookie("csrfToken", csrfToken, {
    httpOnly: false,
    ...security,
    path: "/",
    maxAge: REFRESH_COOKIE_MAX_AGE,
  });
}

export function clearAuthCookies(res) {
  const security = cookieSecurityOptions();

  res.clearCookie("refreshToken", {
    httpOnly: true,
    ...security,
    path: "/api/auth",
  });

  res.clearCookie("csrfToken", {
    httpOnly: false,
    ...security,
    path: "/",
  });
}

export function issueSessionTokens(user) {
  const userId = user._id.toString();

  const accessToken = jwt.sign(
    { sub: userId, role: user.role },
    env.JWT_ACCESS_SECRET,
    { expiresIn: ACCESS_TOKEN_TTL }
  );

  const refreshToken = jwt.sign(
    { sub: userId, jti: crypto.randomUUID() },
    env.JWT_REFRESH_SECRET,
    { expiresIn: REFRESH_TOKEN_TTL }
  );

  const csrfToken = crypto.randomBytes(32).toString("hex");

  return { accessToken, refreshToken, csrfToken };
}

export function sanitizeUser(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    vehicles: user.vehicles ?? [],
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
