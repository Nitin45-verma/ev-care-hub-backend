import { Router } from "express";
import { checkout, getMyOrders } from "../controllers/order.controller.js";
import { authJwt } from "../middlewares/authJwt.js";
import { createCheckoutRateLimiter } from "../middlewares/rateLimit.js";
import { validate } from "../middlewares/validate.js";
import { checkoutSchema } from "../validators/order.schemas.js";

export function createOrderRouter({ rateLimitOptions } = {}) {
  const router = Router();
  const checkoutLimiter = createCheckoutRateLimiter(rateLimitOptions);

  router.use(authJwt);

  router.post("/checkout", checkoutLimiter, validate(checkoutSchema), checkout);
  router.get("/my", getMyOrders);

  return router;
}

export default createOrderRouter();
