import mongoose from "mongoose";
import { SCOOTER_AVAILABILITY } from "./constants.js";
import { isNonNegativeInteger, paisePath } from "./validators.js";

const { Schema } = mongoose;

const imageSchema = new Schema(
  {
    url: { type: String, required: true, trim: true, maxlength: 500 },
    fileId: { type: String, required: true, trim: true, maxlength: 200 },
  },
  { _id: false }
);

const scooterSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 140 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 160,
      match: [/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase kebab-case"],
    },
    brand: { type: String, required: true, trim: true, maxlength: 80 },
    price: paisePath({ required: true }),
    colours: {
      type: [{ type: String, trim: true, maxlength: 40 }],
      default: [],
      validate: {
        validator(value) {
          return Array.isArray(value) && value.length <= 20;
        },
        message: "At most 20 colours are allowed",
      },
    },
    rangeKm: {
      type: Number,
      required: true,
      validate: {
        validator(value) {
          return isNonNegativeInteger(value) && value >= 1;
        },
        message: "rangeKm must be a positive integer",
      },
    },
    topSpeed: {
      type: Number,
      required: true,
      validate: {
        validator(value) {
          return isNonNegativeInteger(value) && value >= 1;
        },
        message: "topSpeed must be a positive integer",
      },
    },
    chargingHours: {
      type: Number,
      required: true,
      min: [0.1, "chargingHours must be greater than 0"],
      max: [48, "chargingHours must be at most 48"],
    },
    battery: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 2000, default: "" },
    images: { type: [imageSchema], default: [] },
    availability: {
      type: String,
      enum: SCOOTER_AVAILABILITY,
      required: true,
      default: "IN_STOCK",
    },
    isActive: { type: Boolean, required: true, default: true },
  },
  { timestamps: true }
);

scooterSchema.index({ brand: 1 });
scooterSchema.index({ availability: 1 });
scooterSchema.index({ isActive: 1 });

export const Scooter =
  mongoose.models.Scooter || mongoose.model("Scooter", scooterSchema);
