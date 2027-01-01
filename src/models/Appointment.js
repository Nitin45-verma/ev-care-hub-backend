import mongoose from "mongoose";
import {
  APPOINTMENT_STATUSES,
  LEGACY_APPOINTMENT_VEHICLE_TYPES,
  SERVICE_TYPES,
  TIME_SLOTS,
  VEHICLE_GENERATIONS,
  isValidGenerationModel,
} from "./constants.js";
import { isIsoDate, isNonNegativeInteger } from "./validators.js";

const { Schema } = mongoose;

const appointmentSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    // Legacy field kept optional so older records remain readable.
    vehicleType: { type: String, enum: LEGACY_APPOINTMENT_VEHICLE_TYPES, required: false },
    generation: { type: String, enum: VEHICLE_GENERATIONS, required: false },
    model: { type: String, required: true, trim: true, maxlength: 80 },
    serviceType: { type: String, enum: SERVICE_TYPES, required: true },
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
    bayNumber: {
      type: Number,
      default: null,
      validate: {
        validator(value) {
          return value == null || (isNonNegativeInteger(value) && value >= 1);
        },
        message: "bayNumber must be an integer >= 1",
      },
    },
    notes: { type: String, trim: true, maxlength: 1000, default: "" },
    status: {
      type: String,
      enum: APPOINTMENT_STATUSES,
      required: true,
      default: "PENDING",
    },
    linkedOrderId: { type: Schema.Types.ObjectId, ref: "Order", default: null },
  },
  { timestamps: true }
);

appointmentSchema.index({ date: 1, timeSlot: 1 });
appointmentSchema.index({ status: 1, date: 1 });
appointmentSchema.index({ generation: 1, model: 1 });
appointmentSchema.index(
  { date: 1, timeSlot: 1, bayNumber: 1 },
  {
    unique: true,
    partialFilterExpression: {
      bayNumber: { $type: "number" },
      status: { $in: ["PENDING", "CONFIRMED", "IN_SERVICE", "READY", "COMPLETED"] },
    },
  }
);

appointmentSchema.pre("validate", function validateGenerationModel() {
  if (this.generation) {
    if (!isValidGenerationModel(this.generation, this.model)) {
      this.invalidate(
        "model",
        `Model ${this.model} is not valid for generation ${this.generation}`
      );
    }
  }
});

export const Appointment =
  mongoose.models.Appointment || mongoose.model("Appointment", appointmentSchema);
