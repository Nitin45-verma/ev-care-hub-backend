import { Router } from "express";
import {
  cancelAppointment,
  createAppointment,
  getMyAppointments,
} from "../controllers/appointment.controller.js";
import { authJwt } from "../middlewares/authJwt.js";
import { validate } from "../middlewares/validate.js";
import { createAppointmentSchema } from "../validators/appointment.schemas.js";

const router = Router();

router.use(authJwt);

router.post("/", validate(createAppointmentSchema), createAppointment);
router.get("/my", getMyAppointments);
router.patch("/:id/cancel", cancelAppointment);

export default router;
