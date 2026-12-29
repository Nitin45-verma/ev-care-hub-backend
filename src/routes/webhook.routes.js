import { Router } from "express";
import { sendError } from "../utils/apiResponse.js";

const router = Router();

router.post("/", (req, res) => {
  if (!Buffer.isBuffer(req.body)) {
    sendError(
      res,
      500,
      "RAW_BODY_MISSING",
      "Webhook body was parsed before the raw-body middleware"
    );
    return;
  }

  sendError(res, 501, "NOT_IMPLEMENTED", "Razorpay webhook handling is not implemented yet");
});

export default router;
