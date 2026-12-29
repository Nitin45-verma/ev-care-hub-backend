import { Router } from "express";
import {
  createPart,
  deleteAdminImage,
  listAdminParts,
  softDeletePart,
  updatePart,
  uploadAdminImage,
} from "../controllers/admin.parts.controller.js";
import { authJwt } from "../middlewares/authJwt.js";
import { requireAdmin } from "../middlewares/requireAdmin.js";
import { uploadSingleImage } from "../middlewares/upload.js";
import { validate } from "../middlewares/validate.js";
import { sendSuccess } from "../utils/apiResponse.js";
import {
  adminPartsQuerySchema,
  createPartSchema,
  updatePartSchema,
} from "../validators/part.schemas.js";

const router = Router();

router.use(authJwt, requireAdmin);

router.get("/ping", (req, res) => {
  sendSuccess(res, { ok: true, role: req.user.role });
});

router.get("/parts", validate(adminPartsQuerySchema, "query"), listAdminParts);
router.post("/parts", validate(createPartSchema), createPart);
router.patch("/parts/:id", validate(updatePartSchema), updatePart);
router.delete("/parts/:id", softDeletePart);

router.post("/upload-image", uploadSingleImage, uploadAdminImage);
router.delete("/images/:fileId", deleteAdminImage);

export default router;
