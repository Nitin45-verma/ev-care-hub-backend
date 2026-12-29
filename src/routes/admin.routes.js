import { Router } from "express";
import { authJwt } from "../middlewares/authJwt.js";
import { requireAdmin } from "../middlewares/requireAdmin.js";
import { sendSuccess } from "../utils/apiResponse.js";

const router = Router();

router.use(authJwt, requireAdmin);

router.get("/ping", (req, res) => {
  sendSuccess(res, { ok: true, role: req.user.role });
});

export default router;
