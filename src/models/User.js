import mongoose from "mongoose";
import {
  LEGACY_APPOINTMENT_VEHICLE_TYPES,
  ROLES,
  VEHICLE_GENERATIONS,
} from "./constants.js";
import { isIndianMobile } from "./validators.js";

const { Schema } = mongoose;

const vehicleSchema = new Schema(
  {
    vehicleType: {
      type: String,
      enum: LEGACY_APPOINTMENT_VEHICLE_TYPES,
      required: false,
    },
    generation: {
      type: String,
      enum: VEHICLE_GENERATIONS,
      required: false,
    },
    model: { type: String, required: true, trim: true, maxlength: 80 },
  },
  { _id: true }
);

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Invalid email"],
    },
    phone: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: isIndianMobile,
        message: "Phone must be a 10-digit Indian mobile number",
      },
    },
    passwordHash: {
      type: String,
      required: true,
      minlength: 59,
      select: false,
    },
    role: { type: String, enum: ROLES, required: true, default: "customer" },
    vehicles: { type: [vehicleSchema], default: [] },
    refreshTokenHash: { type: String, default: null, select: false },
  },
  { timestamps: true }
);

export const User = mongoose.models.User || mongoose.model("User", userSchema);
