import { Router } from "express";
import {
  getPublicScooterBySlug,
  listPublicScooters,
} from "../controllers/scooter.controller.js";
import { validate } from "../middlewares/validate.js";
import { publicScootersQuerySchema } from "../validators/scooter.schemas.js";

const router = Router();

router.get("/", validate(publicScootersQuerySchema, "query"), listPublicScooters);
router.get("/:slug", getPublicScooterBySlug);

export default router;
