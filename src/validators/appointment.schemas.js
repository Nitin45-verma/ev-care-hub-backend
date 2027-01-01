import { z } from "zod";
import {
  GENERATION_MODELS,
  SERVICE_TYPES,
  TIME_SLOTS,
  VEHICLE_GENERATIONS,
  isValidGenerationModel,
} from "../models/constants.js";
import { isIsoDate } from "../models/validators.js";

const ALL_MODEL_KEYS = Object.freeze([
  ...new Set(Object.values(GENERATION_MODELS).flat()),
]);

const dateSchema = z
  .string()
  .trim()
  .refine(isIsoDate, "date must be a real calendar date in YYYY-MM-DD form");

export const slotsQuerySchema = z.object({
  date: dateSchema,
});

export const createAppointmentSchema = z
  .object({
    generation: z.enum(VEHICLE_GENERATIONS),
    model: z.enum(ALL_MODEL_KEYS),
    serviceType: z.enum(SERVICE_TYPES),
    date: dateSchema,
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
