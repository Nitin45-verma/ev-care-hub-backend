import { z } from "zod";
import {
  DELIVERY_METHODS,
  FULFILLMENT_TYPES,
  GENERATION_MODELS,
  SERVICE_TYPES,
  TIME_SLOTS,
  VEHICLE_GENERATIONS,
  isValidGenerationModel,
} from "../models/constants.js";

const ALL_MODEL_KEYS = Object.freeze([
  ...new Set(Object.values(GENERATION_MODELS).flat()),
]);
import {
  isIndianMobile,
  isIndianPostalCode,
  isIsoDate,
} from "../models/validators.js";

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-f\d]{24}$/i, "Must be a valid ObjectId");

const checkoutItemSchema = z.object({
  partId: objectIdSchema,
  qty: z.number().int().min(1).max(100),
  fulfillmentType: z.enum(FULFILLMENT_TYPES),
});

const shippingAddressSchema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z
    .string()
    .trim()
    .refine(isIndianMobile, "Phone must be a 10-digit Indian mobile number"),
  line1: z.string().trim().min(2).max(160),
  line2: z.string().trim().max(160).optional().default(""),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  postalCode: z
    .string()
    .trim()
    .refine(isIndianPostalCode, "postalCode must be a 6-digit PIN code"),
});

const appointmentInputSchema = z
  .object({
    generation: z.enum(VEHICLE_GENERATIONS),
    model: z.enum(ALL_MODEL_KEYS),
    serviceType: z.enum(SERVICE_TYPES),
    date: z
      .string()
      .trim()
      .refine(isIsoDate, "date must be a real calendar date in YYYY-MM-DD form"),
    timeSlot: z.enum(TIME_SLOTS),
    notes: z.string().trim().max(1000).optional().default(""),
  })
  .superRefine((data, ctx) => {
    if (!isValidGenerationModel(data.generation, data.model)) {
      ctx.addIssue({
        code: "custom",
        path: ["model"],
        message: `Model ${data.model} is not valid for generation ${data.generation}`,
      });
    }
  });

export const checkoutSchema = z
  .object({
    items: z.array(checkoutItemSchema).max(50).default([]),
    deliveryMethod: z.enum(DELIVERY_METHODS).optional(),
    shippingAddress: shippingAddressSchema.optional(),
    appointmentId: objectIdSchema.optional(),
    appointment: appointmentInputSchema.optional(),
  })
  .superRefine((data, ctx) => {
    const hasItems = data.items.length > 0;
    const hasReplacement = data.items.some(
      (item) => item.fulfillmentType === "REPLACE_AT_CENTER"
    );

    if (!hasItems && !data.appointmentId && !data.appointment) {
      ctx.addIssue({
        code: "custom",
        path: ["items"],
        message:
          "Checkout requires at least one item or an appointment for a service deposit",
      });
    }

    if (data.appointmentId && data.appointment) {
      ctx.addIssue({
        code: "custom",
        path: ["appointmentId"],
        message: "Provide either appointmentId or appointment details, not both",
      });
    }

    if (hasReplacement && !data.appointmentId && !data.appointment) {
      ctx.addIssue({
        code: "custom",
        path: ["appointment"],
        message:
          "REPLACE_AT_CENTER items require an appointmentId or appointment slot",
      });
    }

    const effectiveDelivery =
      data.deliveryMethod ?? (hasItems ? undefined : "CENTER");

    if (!effectiveDelivery) {
      ctx.addIssue({
        code: "custom",
        path: ["deliveryMethod"],
        message: "deliveryMethod is required",
      });
    }

    if (effectiveDelivery === "SHIP" && !data.shippingAddress) {
      ctx.addIssue({
        code: "custom",
        path: ["shippingAddress"],
        message: "shippingAddress is required when deliveryMethod is SHIP",
      });
    }
  });
