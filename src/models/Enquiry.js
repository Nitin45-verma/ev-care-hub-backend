import mongoose from "mongoose";
import { ENQUIRY_STATUSES, ENQUIRY_TYPES } from "./constants.js";
import { isIndianMobile, isIsoDate } from "./validators.js";

const { Schema } = mongoose;

const enquirySchema = new Schema(
  {
    type: {
      type: String,
      enum: ENQUIRY_TYPES,
      required: true,
      default: "ENQUIRY",
    },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    phone: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: isIndianMobile,
        message: "Phone must be a 10-digit Indian mobile number",
      },
    },
    scooterId: { type: Schema.Types.ObjectId, ref: "Scooter", default: null },
    scooterName: { type: String, trim: true, maxlength: 140, default: "" },
    preferredDate: {
      type: String,
      trim: true,
      default: null,
      validate: {
        validator(value) {
          return value == null || value === "" || isIsoDate(value);
        },
        message: "preferredDate must be a real calendar date in YYYY-MM-DD form",
      },
    },
    message: { type: String, trim: true, maxlength: 1000, default: "" },
    status: {
      type: String,
      enum: ENQUIRY_STATUSES,
      required: true,
      default: "NEW",
    },
    adminNotes: { type: String, trim: true, maxlength: 1000, default: "" },
  },
  { timestamps: true }
);

enquirySchema.index({ status: 1, createdAt: -1 });
enquirySchema.index({ type: 1, createdAt: -1 });

export const Enquiry =
  mongoose.models.Enquiry || mongoose.model("Enquiry", enquirySchema);
