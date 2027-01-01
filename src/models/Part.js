import mongoose from "mongoose";
import {
  COMPATIBILITY_VALUES,
  DISCOUNT_TYPES,
  LEGACY_VEHICLE_TYPES,
  PART_CATEGORIES,
  UNIVERSAL_COMPATIBILITY,
} from "./constants.js";
import { isNonNegativeInteger, paisePath } from "./validators.js";

const { Schema } = mongoose;

const imageSchema = new Schema(
  {
    url: { type: String, required: true, trim: true, maxlength: 500 },
    fileId: { type: String, required: true, trim: true, maxlength: 200 },
  },
  { _id: false }
);

const partSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 140 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 160,
      match: [/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase kebab-case"],
    },
    sku: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      maxlength: 40,
      match: [/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/, "SKU must be uppercase letters, numbers, and hyphens"],
    },
    category: { type: String, enum: PART_CATEGORIES, required: true },
    compatibility: {
      type: [{ type: String, enum: COMPATIBILITY_VALUES }],
      default: [],
    },
    // Legacy field kept optional so existing OLA_S1 / EV_RICKSHAW parts remain readable without guessing generation.
    vehicleType: { type: String, enum: LEGACY_VEHICLE_TYPES, required: false },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    price: paisePath({ required: true }),
    discountType: { type: String, enum: DISCOUNT_TYPES, required: true, default: "NONE" },
    discountValue: {
      type: Number,
      required: true,
      default: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "discountValue must be a non-negative integer",
      },
    },
    quantity: {
      type: Number,
      required: true,
      default: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "quantity must be a non-negative integer",
      },
    },
    reservedQty: {
      type: Number,
      required: true,
      default: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "reservedQty must be a non-negative integer",
      },
    },
    lowStockThreshold: {
      type: Number,
      required: true,
      default: 5,
      validate: {
        validator: isNonNegativeInteger,
        message: "lowStockThreshold must be a non-negative integer",
      },
    },
    laborCharge: paisePath({ required: true, defaultValue: 0 }),
    isReplacementAvailable: { type: Boolean, required: true, default: true },
    images: { type: [imageSchema], default: [] },
    isActive: { type: Boolean, required: true, default: true },
  },
  { timestamps: true }
);

partSchema.index({ category: 1 });
partSchema.index({ compatibility: 1 });
partSchema.index({ vehicleType: 1 });

partSchema.pre("validate", function rejectInvalidPricing() {
  if (Array.isArray(this.compatibility)) {
    const unique = [...new Set(this.compatibility)];
    this.compatibility = unique;
    if (unique.includes(UNIVERSAL_COMPATIBILITY) && unique.length > 1) {
      this.invalidate(
        "compatibility",
        "UNIVERSAL cannot be combined with other compatibility values"
      );
    }
    if ((this.isNew || this.isModified("compatibility")) && unique.length === 0) {
      this.invalidate(
        "compatibility",
        "At least one compatibility value is required"
      );
    }
  } else if (this.isNew || this.isModified("compatibility")) {
    this.invalidate(
      "compatibility",
      "At least one compatibility value is required"
    );
  }
  if (this.reservedQty > this.quantity) {
    this.invalidate("reservedQty", "reservedQty cannot exceed quantity");
  }
  if (this.discountType === "NONE" && this.discountValue !== 0) {
    this.invalidate("discountValue", "discountValue must be 0 when discountType is NONE");
  }
  if (this.discountType === "PERCENT" && this.discountValue > 100) {
    this.invalidate("discountValue", "Percent discount cannot exceed 100");
  }
  if (this.discountType === "FLAT" && this.discountValue > this.price) {
    this.invalidate("discountValue", "Flat discount cannot exceed price");
  }
});

export const Part = mongoose.models.Part || mongoose.model("Part", partSchema);
