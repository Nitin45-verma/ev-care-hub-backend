import { z } from "zod";
import {
  DISCOUNT_TYPES,
  PART_CATEGORIES,
  VEHICLE_TYPES,
} from "../models/constants.js";

const imageItemSchema = z.object({
  url: z.string().trim().url("Invalid image URL").max(500),
  fileId: z.string().trim().min(1, "fileId is required").max(200),
});

export const publicPartsQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.enum(PART_CATEGORIES).optional(),
  vehicleType: z.enum(VEHICLE_TYPES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
  sort: z
    .enum(["newest", "price_asc", "price_desc", "title_asc"])
    .default("newest"),
});

export const adminPartsQuerySchema = publicPartsQuerySchema.extend({
  isActive: z.enum(["true", "false"]).optional(),
});

export const createPartSchema = z.object({
  title: z.string().trim().min(2).max(140),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase kebab-case")
    .max(160)
    .optional(),
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/,
      "SKU must be uppercase letters, numbers, and hyphens"
    )
    .max(40),
  category: z.enum(PART_CATEGORIES),
  vehicleType: z.enum(VEHICLE_TYPES),
  description: z.string().trim().min(1).max(2000),
  price: z.number().int().min(0),
  discountType: z.enum(DISCOUNT_TYPES).default("NONE"),
  discountValue: z.number().int().min(0).default(0),
  quantity: z.number().int().min(0).default(0),
  lowStockThreshold: z.number().int().min(0).default(5),
  laborCharge: z.number().int().min(0).default(0),
  isReplacementAvailable: z.boolean().default(true),
  images: z.array(imageItemSchema).max(10).default([]),
  isActive: z.boolean().default(true),
});

export const updatePartSchema = createPartSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided for update",
  });
