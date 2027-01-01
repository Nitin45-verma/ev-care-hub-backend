import { rateLimit } from "express-rate-limit";
import { sendError } from "../utils/apiResponse.js";

/**
 * Creates a rate-limiting middleware for authentication endpoints.
 */
export function createAuthRateLimiter({
  windowMs = 15 * 60 * 1000,
  limit = 30,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler(_req, res) {
      sendError(
        res,
        429,
        "RATE_LIMITED",
        "Too many requests, please try again later"
      );
    },
  });
}

/**
 * Creates a rate-limiting middleware for checkout endpoints.
 */
export function createCheckoutRateLimiter({
  windowMs = 15 * 60 * 1000,
  limit = 20,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler(_req, res) {
      sendError(
        res,
        429,
        "RATE_LIMITED",
        "Too many checkout requests, please try again later"
      );
    },
  });
}

/**
 * Creates a rate-limiting middleware for public enquiry submissions.
 */
export function createEnquiryRateLimiter({
  windowMs = 15 * 60 * 1000,
  limit = 10,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler(_req, res) {
      sendError(
        res,
        429,
        "RATE_LIMITED",
        "Too many enquiry requests, please try again later"
      );
    },
  });
}
