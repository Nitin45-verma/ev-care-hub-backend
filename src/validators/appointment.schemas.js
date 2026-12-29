import { z } from "zod";
import {
  APPOINTMENT_VEHICLE_TYPES,
  SERVICE_TYPES,
  TIME_SLOTS,
} from "../models/constants.js";
import { isIsoDate } from "../models/validators.js";

const dateSchema = z
  .string()
  .trim()
  .refine(isIsoDate, "date must be a real calendar date in YYYY-MM-DD form");

export const slotsQuerySchema = z.object({
  date: dateSchema,
});

export const createAppointmentSchema = z.object({
  vehicleType: z.enum(APPOINTMENT_VEHICLE_TYPES),
  model: z.string().trim().min(1, "Model is required").max(80),
  serviceType: z.enum(SERVICE_TYPES),
  date: dateSchema,
  timeSlot: z.enum(TIME_SLOTS),
  notes: z.string().trim().max(1000).optional().default(""),
});
