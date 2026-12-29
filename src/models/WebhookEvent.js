import mongoose from "mongoose";

const { Schema } = mongoose;

const webhookEventSchema = new Schema(
  {
    eventId: { type: String, required: true, unique: true, trim: true, maxlength: 128 },
    eventType: { type: String, required: true, trim: true, maxlength: 128 },
    processed: { type: Boolean, required: true, default: false },
    processedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export const WebhookEvent =
  mongoose.models.WebhookEvent || mongoose.model("WebhookEvent", webhookEventSchema);
