import mongoose from "mongoose";
import { SETTINGS_KEY } from "./constants.js";
import {
  isHHMM,
  isIndianMobile,
  isIndianPostalCode,
  isNonNegativeInteger,
  minutesFromHHMM,
  paisePath,
} from "./validators.js";

const { Schema } = mongoose;

const addressSchema = new Schema(
  {
    line1: { type: String, required: true, trim: true, maxlength: 160 },
    line2: { type: String, trim: true, maxlength: 160, default: "" },
    city: { type: String, required: true, trim: true, maxlength: 80 },
    state: { type: String, required: true, trim: true, maxlength: 80 },
    postalCode: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: isIndianPostalCode,
        message: "postalCode must be a 6-digit PIN code",
      },
    },
  },
  { _id: false }
);

const operatingHoursSchema = new Schema(
  {
    days: { type: String, required: true, trim: true, maxlength: 80 },
    open: {
      type: String,
      required: true,
      trim: true,
      validate: { validator: isHHMM, message: "open must be HH:MM" },
    },
    close: {
      type: String,
      required: true,
      trim: true,
      validate: { validator: isHHMM, message: "close must be HH:MM" },
    },
  },
  { _id: false }
);

const bannerSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    subtitle: { type: String, trim: true, maxlength: 200, default: "" },
    imageUrl: { type: String, required: true, trim: true, maxlength: 500 },
    fileId: { type: String, required: true, trim: true, maxlength: 200 },
    href: { type: String, trim: true, maxlength: 300, default: "" },
    isActive: { type: Boolean, required: true, default: true },
  },
  { _id: true }
);

const announcementSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 160 },
    message: { type: String, trim: true, maxlength: 300, default: "" },
    href: { type: String, trim: true, maxlength: 300, default: "" },
    isActive: { type: Boolean, required: true, default: true },
  },
  { _id: true }
);

function isOptionalHttpUrl(value) {
  if (value === "" || value == null) return true;
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const siteSettingsSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      enum: [SETTINGS_KEY],
      default: SETTINGS_KEY,
    },
    centerName: { type: String, required: true, trim: true, maxlength: 120 },
    address: { type: addressSchema, required: true },
    phone: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: isIndianMobile,
        message: "Phone must be a 10-digit Indian mobile number",
      },
    },
    extraPhones: {
      type: [
        {
          type: String,
          trim: true,
          validate: {
            validator: isIndianMobile,
            message: "Each extra phone must be a 10-digit Indian mobile number",
          },
        },
      ],
      default: [],
      validate: {
        validator(value) {
          return Array.isArray(value) && value.length <= 5;
        },
        message: "At most 5 extra phone numbers are allowed",
      },
    },
    instagram: {
      type: String,
      trim: true,
      maxlength: 300,
      default: "",
      validate: {
        validator: isOptionalHttpUrl,
        message: "instagram must be a valid http(s) URL",
      },
    },
    mapsUrl: {
      type: String,
      trim: true,
      maxlength: 500,
      default: "",
      validate: {
        validator: isOptionalHttpUrl,
        message: "mapsUrl must be a valid http(s) URL",
      },
    },
    operatingHours: { type: operatingHoursSchema, required: true },
    slotCapacity: {
      type: Number,
      required: true,
      default: 1,
      validate: {
        validator(value) {
          return isNonNegativeInteger(value) && value >= 1;
        },
        message: "slotCapacity must be an integer >= 1",
      },
    },
    banners: { type: [bannerSchema], default: [] },
    announcements: { type: [announcementSchema], default: [] },
    gstPercent: {
      type: Number,
      required: true,
      default: 18,
      validate: {
        validator(value) {
          return isNonNegativeInteger(value) && value <= 100;
        },
        message: "gstPercent must be an integer from 0 to 100",
      },
    },
    defaultLaborCharge: paisePath({ required: true, defaultValue: 0 }),
    serviceDepositAmount: paisePath({ required: true, defaultValue: 0 }),
  },
  { timestamps: true }
);

siteSettingsSchema.pre("validate", function rejectInvalidHours() {
  const hours = this.operatingHours;
  if (!hours?.open || !hours?.close || !isHHMM(hours.open) || !isHHMM(hours.close)) {
    return;
  }
  if (minutesFromHHMM(hours.open) >= minutesFromHHMM(hours.close)) {
    this.invalidate("operatingHours.close", "close must be after open");
  }
});

export const SiteSettings =
  mongoose.models.SiteSettings || mongoose.model("SiteSettings", siteSettingsSchema);
