import { z } from "zod";
import { SCOOTER_AVAILABILITY } from "../models/constants.js";

const imageItemSchema = z.object({
  url: z.string().trim().url("Invalid image URL").max(500),
  fileId: z.string().trim().min(1, "fileId is required").max(200),
});

export const publicScootersQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  brand: z.string().trim().max(80).optional(),
  availability: z.enum(SCOOTER_AVAILABILITY).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
  sort: z
    .enum(["newest", "price_asc", "price_desc", "name_asc"])
    .default("newest"),
});

export const adminScootersQuerySchema = publicScootersQuerySchema.extend({
  isActive: z.enum(["true", "false"]).optional(),
});

export const createScooterSchema = z.object({
  name: z.string().trim().min(2).max(140),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase kebab-case")
    .max(160)
    .optional(),
  brand: z.string().trim().min(1).max(80),
  price: z.number().int().min(0),
  colours: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  rangeKm: z.number().int().min(1).max(1000),
  topSpeed: z.number().int().min(1).max(300),
  chargingHours: z.number().positive().max(48),
  battery: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional().default(""),
  images: z.array(imageItemSchema).max(10).default([]),
  availability: z.enum(SCOOTER_AVAILABILITY).default("IN_STOCK"),
  isActive: z.boolean().default(true),
});

export const updateScooterSchema = createScooterSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided for update",
  });
