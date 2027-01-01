import { z } from "zod";
import {
  APPOINTMENT_STATUSES,
  DELIVERY_METHODS,
  FULFILLMENT_TYPES,
  GENERATION_MODELS,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  SERVICE_TYPES,
  TIME_SLOTS,
  VEHICLE_GENERATIONS,
  isValidGenerationModel,
} from "../models/constants.js";

const ALL_MODEL_KEYS = Object.freeze([
  ...new Set(Object.values(GENERATION_MODELS).flat()),
]);
import {
  isHHMM,
  isIndianMobile,
  isIndianPostalCode,
  isIsoDate,
  minutesFromHHMM,
} from "../models/validators.js";

const dateSchema = z
  .string()
  .trim()
  .refine(isIsoDate, "date must be a real calendar date in YYYY-MM-DD form");

const paginationQuery = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

export const adminAppointmentsQuerySchema = z
  .object({
    status: z.enum(APPOINTMENT_STATUSES).optional(),
    date: dateSchema.optional(),
    generation: z.enum(VEHICLE_GENERATIONS).optional(),
    model: z.enum(ALL_MODEL_KEYS).optional(),
    serviceType: z.enum(SERVICE_TYPES).optional(),
    ...paginationQuery,
  })
  .superRefine((data, ctx) => {
    if (
      data.generation &&
      data.model &&
      !isValidGenerationModel(data.generation, data.model)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["model"],
        message: `Model ${data.model} is not valid for generation ${data.generation}`,
      });
    }
  });

export const updateAdminAppointmentSchema = z
  .object({
    status: z.enum(APPOINTMENT_STATUSES).optional(),
    date: dateSchema.optional(),
    timeSlot: z.enum(TIME_SLOTS).optional(),
    bayNumber: z.number().int().min(1).nullable().optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine(
    (data) =>
      data.status !== undefined ||
      data.date !== undefined ||
      data.timeSlot !== undefined ||
      data.bayNumber !== undefined ||
      data.notes !== undefined,
    { message: "At least one field must be provided for update" }
  );

export const adminOrdersQuerySchema = z.object({
  orderStatus: z.enum(ORDER_STATUSES).optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  fulfillmentType: z.enum(FULFILLMENT_TYPES).optional(),
  deliveryMethod: z.enum(DELIVERY_METHODS).optional(),
  orderType: z.enum(["PARTS", "SERVICE_DEPOSIT"]).optional(),
  search: z.string().trim().max(80).optional(),
  ...paginationQuery,
});

export const updateAdminOrderStatusSchema = z.object({
  orderStatus: z.enum(ORDER_STATUSES),
});

export const refundOrderSchema = z.object({
  amount: z.number().int().positive("Refund amount must be a positive integer in paise").optional(),
  reason: z.string().trim().min(2, "Refund reason is required").max(240).optional(),
});

const bannerSchema = z.object({
  title: z.string().trim().min(1).max(120),
  subtitle: z.string().trim().max(200).optional().default(""),
  imageUrl: z.string().trim().url().max(500),
  fileId: z.string().trim().min(1).max(200),
  href: z.string().trim().max(300).optional().default(""),
  isActive: z.boolean().optional().default(true),
});

const announcementSchema = z.object({
  title: z.string().trim().min(1).max(160),
  message: z.string().trim().max(300).optional().default(""),
  href: z.string().trim().max(300).optional().default(""),
  isActive: z.boolean().optional().default(true),
});

const optionalHttpUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((value) => {
    if (!value) return true;
    try {
      const parsed = new URL(value);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }, "Must be a valid http(s) URL");

export const updateSettingsSchema = z.object({
  centerName: z.string().trim().min(2).max(120),
  address: z.object({
    line1: z.string().trim().min(2).max(160),
    line2: z.string().trim().max(160).optional().default(""),
    city: z.string().trim().min(2).max(80),
    state: z.string().trim().min(2).max(80),
    postalCode: z
      .string()
      .trim()
      .refine(isIndianPostalCode, "postalCode must be a 6-digit PIN code"),
  }),
  phone: z
    .string()
    .trim()
    .refine(isIndianMobile, "Phone must be a 10-digit Indian mobile number"),
  extraPhones: z
    .array(
      z
        .string()
        .trim()
        .refine(isIndianMobile, "Each extra phone must be a 10-digit Indian mobile number")
    )
    .max(5, "At most 5 extra phone numbers are allowed")
    .optional()
    .default([]),
  instagram: optionalHttpUrlSchema.max(300).optional().default(""),
  mapsUrl: optionalHttpUrlSchema.optional().default(""),
  operatingHours: z
    .object({
      days: z.string().trim().min(2).max(80),
      open: z.string().trim().refine(isHHMM, "open must be HH:MM"),
      close: z.string().trim().refine(isHHMM, "close must be HH:MM"),
    })
    .refine(
      (hours) => minutesFromHHMM(hours.open) < minutesFromHHMM(hours.close),
      { path: ["close"], message: "close must be after open" }
    ),
  slotCapacity: z.number().int().min(1).max(100),
  banners: z.array(bannerSchema).max(20).default([]),
  announcements: z.array(announcementSchema).max(20).optional().default([]),
  gstPercent: z.number().int().min(0).max(100),
  defaultLaborCharge: z.number().int().min(0).default(0),
  serviceDepositAmount: z.number().int().min(0).default(0),
});
