import { Router } from "express";
import { checkout, getMyOrders } from "../controllers/order.controller.js";
import { authJwt } from "../middlewares/authJwt.js";
import { validate } from "../middlewares/validate.js";
import { checkoutSchema } from "../validators/order.schemas.js";

const router = Router();

router.use(authJwt);

router.post("/checkout", validate(checkoutSchema), checkout);
router.get("/my", getMyOrders);

export default router;
