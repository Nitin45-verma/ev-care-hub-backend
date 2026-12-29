import { Router } from "express";
import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/apiResponse.js";

const router = Router();

router.get(
  "/health",
  asyncHandler(async (_req, res) => {
    const dbConnected = mongoose.connection.readyState === 1;
    sendSuccess(res, {
      status: "ok",
      db: dbConnected ? "connected" : "disconnected",
    });
  })
);

export default router;
