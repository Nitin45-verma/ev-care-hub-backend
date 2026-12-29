import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { HttpError } from "../middlewares/errorHandler.js";
import { User } from "../models/User.js";
import {
  clearAuthCookies,
  hashToken,
  issueSessionTokens,
  sanitizeUser,
  setAuthCookies,
  timingSafeEqualHex,
} from "../services/auth.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const BCRYPT_ROUNDS = 12;

export const register = asyncHandler(async (req, res) => {
  const { name, email, phone, password } = req.body;

  const existing = await User.findOne({ email });
  if (existing) {
    throw new HttpError(
      409,
      "EMAIL_EXISTS",
      "An account with this email already exists"
    );
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  let user;
  try {
    user = await User.create({
      name,
      email,
      phone,
      passwordHash,
      role: "customer",
      vehicles: [],
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw new HttpError(
        409,
        "EMAIL_EXISTS",
        "An account with this email already exists"
      );
    }
    throw error;
  }

  const { accessToken, refreshToken, csrfToken } = issueSessionTokens(user);
  user.refreshTokenHash = hashToken(refreshToken);
  await user.save();

  setAuthCookies(res, refreshToken, csrfToken);
  sendSuccess(res, { accessToken, user: sanitizeUser(user) }, 201);
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  const user = await User.findOne({ email }).select("+passwordHash");
  if (!user) {
    throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  const passwordMatches = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatches) {
    throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  const { accessToken, refreshToken, csrfToken } = issueSessionTokens(user);
  user.refreshTokenHash = hashToken(refreshToken);
  await user.save();

  setAuthCookies(res, refreshToken, csrfToken);
  sendSuccess(res, { accessToken, user: sanitizeUser(user) });
});

export const refresh = asyncHandler(async (req, res) => {
  const refreshToken = req.cookies?.refreshToken;
  if (!refreshToken) {
    throw new HttpError(401, "UNAUTHORIZED", "Refresh token missing");
  }

  let payload;
  try {
    payload = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET);
  } catch {
    clearAuthCookies(res);
    throw new HttpError(401, "UNAUTHORIZED", "Invalid or expired refresh token");
  }

  if (!payload || typeof payload.sub !== "string") {
    clearAuthCookies(res);
    throw new HttpError(401, "UNAUTHORIZED", "Invalid refresh token");
  }

  const user = await User.findById(payload.sub).select("+refreshTokenHash");
  if (!user) {
    clearAuthCookies(res);
    throw new HttpError(401, "UNAUTHORIZED", "Invalid refresh token");
  }

  const incomingHash = hashToken(refreshToken);
  if (
    !user.refreshTokenHash ||
    !timingSafeEqualHex(user.refreshTokenHash, incomingHash)
  ) {
    user.refreshTokenHash = null;
    await user.save();
    clearAuthCookies(res);
    throw new HttpError(
      401,
      "REFRESH_TOKEN_REUSED",
      "Refresh token reuse detected; session revoked"
    );
  }

  const tokens = issueSessionTokens(user);
  user.refreshTokenHash = hashToken(tokens.refreshToken);
  await user.save();

  setAuthCookies(res, tokens.refreshToken, tokens.csrfToken);
  sendSuccess(res, { accessToken: tokens.accessToken, user: sanitizeUser(user) });
});

export const logout = asyncHandler(async (req, res) => {
  const refreshToken = req.cookies?.refreshToken;
  if (refreshToken) {
    try {
      const payload = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET);
      if (payload && typeof payload.sub === "string") {
        await User.findByIdAndUpdate(payload.sub, { refreshTokenHash: null });
      }
    } catch {
      // Clear cookies even if the refresh token is expired or invalid.
    }
  }

  clearAuthCookies(res);
  sendSuccess(res, { message: "Logged out" });
});

export const me = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) {
    throw new HttpError(401, "UNAUTHORIZED", "User not found");
  }

  sendSuccess(res, { user: sanitizeUser(user) });
});
