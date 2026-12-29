import mongoose from "mongoose";
import { TIME_SLOTS } from "./constants.js";
import { isIsoDate, isNonNegativeInteger } from "./validators.js";

const { Schema } = mongoose;

const slotBookingSchema = new Schema(
  {
    date: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: isIsoDate,
        message: "date must be a real calendar date in YYYY-MM-DD form",
      },
    },
    timeSlot: { type: String, enum: TIME_SLOTS, required: true },
    bookedCount: {
      type: Number,
      required: true,
      default: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "bookedCount must be a non-negative integer",
      },
    },
  },
  { timestamps: true }
);

slotBookingSchema.index({ date: 1, timeSlot: 1 }, { unique: true });

export const SlotBooking =
  mongoose.models.SlotBooking || mongoose.model("SlotBooking", slotBookingSchema);
