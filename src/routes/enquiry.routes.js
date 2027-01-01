import { Router } from "express";
import { createEnquiry } from "../controllers/enquiry.controller.js";
import { createEnquiryRateLimiter } from "../middlewares/rateLimit.js";
import { validate } from "../middlewares/validate.js";
import { createEnquirySchema } from "../validators/enquiry.schemas.js";

export function createEnquiryRouter({ rateLimitOptions } = {}) {
  const router = Router();
  const enquiryLimiter = createEnquiryRateLimiter(rateLimitOptions);

  router.post("/", enquiryLimiter, validate(createEnquirySchema), createEnquiry);

  return router;
}
