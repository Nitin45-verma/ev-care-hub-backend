import { Router } from "express";
import { listSlots } from "../controllers/slot.controller.js";
import { validate } from "../middlewares/validate.js";
import { slotsQuerySchema } from "../validators/appointment.schemas.js";

const router = Router();

router.get("/", validate(slotsQuerySchema, "query"), listSlots);

export default router;
