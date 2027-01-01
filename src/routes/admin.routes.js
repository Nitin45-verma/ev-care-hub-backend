import { Router } from "express";
import {
  listAdminEnquiries,
  updateAdminEnquiry,
} from "../controllers/admin.enquiries.controller.js";
import {
  listAdminAppointments,
  updateAdminAppointment,
} from "../controllers/admin.appointments.controller.js";
import { getAdminDashboard } from "../controllers/admin.dashboard.controller.js";
import {
  listAdminOrders,
  refundAdminOrder,
  updateAdminOrderStatus,
} from "../controllers/admin.orders.controller.js";
import {
  createPart,
  deleteAdminImage,
  getAdminPartById,
  listAdminParts,
  softDeletePart,
  updatePart,
  uploadAdminImage,
} from "../controllers/admin.parts.controller.js";
import {
  createScooter,
  getAdminScooterById,
  listAdminScooters,
  softDeleteScooter,
  updateScooter,
} from "../controllers/admin.scooters.controller.js";
import {
  getAdminSettings,
  updateAdminSettings,
} from "../controllers/settings.controller.js";
import { authJwt } from "../middlewares/authJwt.js";
import { requireAdmin } from "../middlewares/requireAdmin.js";
import { uploadSingleImage } from "../middlewares/upload.js";
import { validate } from "../middlewares/validate.js";
import { sendSuccess } from "../utils/apiResponse.js";
import {
  adminAppointmentsQuerySchema,
  adminOrdersQuerySchema,
  refundOrderSchema,
  updateAdminAppointmentSchema,
  updateAdminOrderStatusSchema,
  updateSettingsSchema,
} from "../validators/admin.schemas.js";
import {
  adminEnquiriesQuerySchema,
  updateAdminEnquirySchema,
} from "../validators/enquiry.schemas.js";
import {
  adminPartsQuerySchema,
  createPartSchema,
  updatePartSchema,
} from "../validators/part.schemas.js";
import {
  adminScootersQuerySchema,
  createScooterSchema,
  updateScooterSchema,
} from "../validators/scooter.schemas.js";

const router = Router();

router.use(authJwt, requireAdmin);

router.get("/ping", (req, res) => {
  sendSuccess(res, { ok: true, role: req.user.role });
});

router.get("/dashboard", getAdminDashboard);

router.get("/parts", validate(adminPartsQuerySchema, "query"), listAdminParts);
router.get("/parts/:id", getAdminPartById);
router.post("/parts", validate(createPartSchema), createPart);
router.patch("/parts/:id", validate(updatePartSchema), updatePart);
router.delete("/parts/:id", softDeletePart);

router.get("/scooters", validate(adminScootersQuerySchema, "query"), listAdminScooters);
router.get("/scooters/:id", getAdminScooterById);
router.post("/scooters", validate(createScooterSchema), createScooter);
router.patch("/scooters/:id", validate(updateScooterSchema), updateScooter);
router.delete("/scooters/:id", softDeleteScooter);

router.get("/enquiries", validate(adminEnquiriesQuerySchema, "query"), listAdminEnquiries);
router.patch("/enquiries/:id", validate(updateAdminEnquirySchema), updateAdminEnquiry);

router.post("/upload-image", uploadSingleImage, uploadAdminImage);
router.delete("/images/:fileId", deleteAdminImage);

router.get(
  "/appointments",
  validate(adminAppointmentsQuerySchema, "query"),
  listAdminAppointments
);
router.patch(
  "/appointments/:id",
  validate(updateAdminAppointmentSchema),
  updateAdminAppointment
);

router.get("/orders", validate(adminOrdersQuerySchema, "query"), listAdminOrders);
router.patch(
  "/orders/:id/status",
  validate(updateAdminOrderStatusSchema),
  updateAdminOrderStatus
);
router.post(
  "/orders/:id/refund",
  validate(refundOrderSchema),
  refundAdminOrder
);

router.get("/settings", getAdminSettings);
router.put("/settings", validate(updateSettingsSchema), updateAdminSettings);

export default router;
