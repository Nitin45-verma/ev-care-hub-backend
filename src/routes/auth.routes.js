import { Router } from "express";
import {
  login,
  logout,
  me,
  refresh,
  register,
} from "../controllers/auth.controller.js";
import { authJwt } from "../middlewares/authJwt.js";
import { requireCsrf } from "../middlewares/csrf.js";
import { createAuthRateLimiter } from "../middlewares/rateLimit.js";
import { validate } from "../middlewares/validate.js";
import { loginSchema, registerSchema } from "../validators/auth.schemas.js";

export function createAuthRouter({ rateLimitOptions } = {}) {
  const router = Router();
  const authLimiter = createAuthRateLimiter(rateLimitOptions);

  router.post("/register", authLimiter, validate(registerSchema), register);
  router.post("/login", authLimiter, validate(loginSchema), login);
  router.post("/refresh", authLimiter, requireCsrf, refresh);
  router.post("/logout", requireCsrf, logout);
  router.get("/me", authJwt, me);

  return router;
}

export default createAuthRouter();
