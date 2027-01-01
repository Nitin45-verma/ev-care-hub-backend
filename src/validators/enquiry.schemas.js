import { z } from "zod";
import { ENQUIRY_STATUSES, ENQUIRY_TYPES } from "../models/constants.js";
import { isIndianMobile, isIsoDate } from "../models/validators.js";

const dateSchema = z
  .string()
  .trim()
  .refine(isIsoDate, "preferredDate must be a real calendar date in YYYY-MM-DD form");

export const createEnquirySchema = z
  .object({
    type: z.enum(ENQUIRY_TYPES).default("ENQUIRY"),
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
    phone: z
      .string()
      .trim()
      .refine(isIndianMobile, "Phone must be a 10-digit Indian mobile number"),
    scooterId: z
      .string()
      .trim()
      .regex(/^[a-f\d]{24}$/i, "scooterId must be a valid ObjectId")
      .optional(),
    scooter: z.string().trim().min(1).max(140).optional(),
    preferredDate: dateSchema.optional().nullable(),
    message: z.string().trim().max(1000).optional().default(""),
  })
  .superRefine((data, ctx) => {
    if (data.type === "TEST_RIDE" && !data.preferredDate) {
      ctx.addIssue({
        code: "custom",
        path: ["preferredDate"],
        message: "preferredDate is required for TEST_RIDE enquiries",
      });
    }
  });

export const adminEnquiriesQuerySchema = z.object({
  type: z.enum(ENQUIRY_TYPES).optional(),
  status: z.enum(ENQUIRY_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const updateAdminEnquirySchema = z
  .object({
    status: z.enum(ENQUIRY_STATUSES).optional(),
    preferredDate: dateSchema.optional().nullable(),
    adminNotes: z.string().trim().max(1000).optional(),
  })
  .refine(
    (data) =>
      data.status !== undefined ||
      data.preferredDate !== undefined ||
      data.adminNotes !== undefined,
    { message: "At least one field must be provided for update" }
  );
