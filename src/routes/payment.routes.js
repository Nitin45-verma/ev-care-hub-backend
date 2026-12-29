import { Router } from "express";
import { verifyPayment } from "../controllers/payment.controller.js";
import { authJwt } from "../middlewares/authJwt.js";
import { validate } from "../middlewares/validate.js";
import { verifyPaymentSchema } from "../validators/payment.schemas.js";

const router = Router();

router.post("/verify", authJwt, validate(verifyPaymentSchema), verifyPayment);

export default router;
