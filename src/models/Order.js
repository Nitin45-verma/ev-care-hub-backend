import mongoose from "mongoose";
import {
  DELIVERY_METHODS,
  FULFILLMENT_TYPES,
  ORDER_STATUSES,
  PAYMENT_PROVIDERS,
  PAYMENT_STATUSES,
} from "./constants.js";
import { isIndianMobile, isIndianPostalCode, paisePath } from "./validators.js";

const { Schema } = mongoose;

const orderItemSchema = new Schema(
  {
    partId: { type: Schema.Types.ObjectId, ref: "Part", required: true },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    qty: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: "qty must be a positive integer",
      },
    },
    unitPrice: paisePath({ required: true }),
    discountApplied: paisePath({ required: true, defaultValue: 0 }),
    laborCharge: paisePath({ required: true, defaultValue: 0 }),
    fulfillmentType: { type: String, enum: FULFILLMENT_TYPES, required: true },
  },
  { _id: true }
);

orderItemSchema.pre("validate", function rejectOversizedDiscount() {
  if (this.discountApplied > this.unitPrice * this.qty) {
    this.invalidate("discountApplied", "discountApplied cannot exceed unitPrice * qty");
  }
});

const shippingAddressSchema = new Schema(
  {
    name: { type: String, trim: true, maxlength: 80 },
    phone: { type: String, trim: true },
    line1: { type: String, trim: true, maxlength: 160 },
    line2: { type: String, trim: true, maxlength: 160, default: "" },
    city: { type: String, trim: true, maxlength: 80 },
    state: { type: String, trim: true, maxlength: 80 },
    postalCode: { type: String, trim: true },
  },
  { _id: false }
);

const paymentSchema = new Schema(
  {
    provider: {
      type: String,
      enum: PAYMENT_PROVIDERS,
      required: true,
      default: "RAZORPAY",
    },
    razorpayOrderId: {
      type: String,
      trim: true,
      maxlength: 64,
      set(value) {
        if (typeof value !== "string") return undefined;
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : undefined;
      },
    },
    razorpayPaymentId: {
      type: String,
      trim: true,
      maxlength: 64,
      default: undefined,
      set(value) {
        if (typeof value !== "string") return undefined;
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : undefined;
      },
    },
    status: {
      type: String,
      enum: PAYMENT_STATUSES,
      required: true,
      default: "CREATED",
    },
    refundId: { type: String, trim: true, maxlength: 64, default: undefined },
    refundAmount: paisePath({ required: false }),
    pendingRefundAmount: paisePath({ required: false, defaultValue: 0 }),
    refundStatus: {
      type: String,
      enum: ["NONE", "PENDING", "PROCESSED", "FAILED"],
      default: "NONE",
    },
    refundReason: { type: String, trim: true, maxlength: 240, default: undefined },
    failureReason: { type: String, trim: true, maxlength: 240, default: undefined },
    paidAt: { type: Date, default: null },
    refundedAt: { type: Date, default: null },
  },
  { _id: false }
);

const orderSchema = new Schema(
  {
    orderNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 40,
    },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    orderType: {
      type: String,
      enum: ["PARTS", "SERVICE_DEPOSIT"],
      required: true,
      default: "PARTS",
    },
    items: {
      type: [orderItemSchema],
      default: [],
      validate: {
        validator(items) {
          if (this.orderType === "SERVICE_DEPOSIT") {
            return Array.isArray(items) && items.length === 0;
          }
          return Array.isArray(items) && items.length > 0;
        },
        message: "Order must contain at least one item",
      },
    },
    subtotal: paisePath({ required: true }),
    laborTotal: paisePath({ required: true, defaultValue: 0 }),
    discountTotal: paisePath({ required: true, defaultValue: 0 }),
    taxTotal: paisePath({ required: true, defaultValue: 0 }),
    grandTotal: paisePath({ required: true }),
    deliveryMethod: { type: String, enum: DELIVERY_METHODS, required: true },
    shippingAddress: { type: shippingAddressSchema, default: undefined },
    appointmentId: { type: Schema.Types.ObjectId, ref: "Appointment", default: null },
    holdExpiresAt: { type: Date, default: null },
    holdReleasePending: { type: Boolean, required: true, default: false },
    payment: { type: paymentSchema, required: true, default: () => ({}) },
    orderStatus: {
      type: String,
      enum: ORDER_STATUSES,
      required: true,
      default: "PAYMENT_PENDING",
    },
  },
  { timestamps: true }
);

orderSchema.index({ userId: 1, createdAt: -1 });
orderSchema.index(
  { "payment.razorpayOrderId": 1 },
  {
    unique: true,
    partialFilterExpression: { "payment.razorpayOrderId": { $type: "string" } },
  }
);

orderSchema.pre("validate", function rejectInconsistentTotals() {
  const expected =
    this.subtotal - this.discountTotal + this.laborTotal + this.taxTotal;
  if (this.grandTotal !== expected) {
    this.invalidate(
      "grandTotal",
      "grandTotal must equal subtotal - discountTotal + laborTotal + taxTotal"
    );
  }

  if (this.deliveryMethod !== "SHIP") return;

  const address = this.shippingAddress;
  if (!address?.name) {
    this.invalidate("shippingAddress.name", "Name is required for SHIP orders");
  }
  if (!isIndianMobile(address?.phone)) {
    this.invalidate("shippingAddress.phone", "A valid mobile number is required for SHIP orders");
  }
  if (!address?.line1) {
    this.invalidate("shippingAddress.line1", "Address line 1 is required for SHIP orders");
  }
  if (!address?.city) {
    this.invalidate("shippingAddress.city", "City is required for SHIP orders");
  }
  if (!address?.state) {
    this.invalidate("shippingAddress.state", "State is required for SHIP orders");
  }
  if (!isIndianPostalCode(address?.postalCode)) {
    this.invalidate("shippingAddress.postalCode", "A 6-digit PIN code is required for SHIP orders");
  }
});

export const Order = mongoose.models.Order || mongoose.model("Order", orderSchema);
