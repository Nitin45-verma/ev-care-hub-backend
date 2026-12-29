import { Router } from "express";
import {
  getPublicPartBySlug,
  listPublicParts,
} from "../controllers/part.controller.js";
import { validate } from "../middlewares/validate.js";
import { publicPartsQuerySchema } from "../validators/part.schemas.js";

const router = Router();

router.get("/", validate(publicPartsQuerySchema, "query"), listPublicParts);
router.get("/:slug", getPublicPartBySlug);

export default router;
