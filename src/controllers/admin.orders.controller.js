import mongoose from "mongoose";
import { createRazorpayRefund } from "../config/razorpay.js";
import { HttpError } from "../middlewares/errorHandler.js";
import { Order } from "../models/Order.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const ALLOWED_ORDER_TRANSITIONS = Object.freeze({
  PAYMENT_PENDING: [],
  CONFIRMED: ["PROCESSING", "READY", "COMPLETED", "CANCELLED"],
  PROCESSING: ["READY", "COMPLETED", "CANCELLED"],
  READY: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
  REFUNDED: [],
});

function formatOrder(doc) {
  const plain = typeof doc?.toObject === "function" ? doc.toObject() : { ...doc };
  return {
    ...plain,
    id: plain._id ? plain._id.toString() : plain.id,
  };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const listAdminOrders = asyncHandler(async (req, res) => {
  const {
    orderStatus,
    paymentStatus,
    fulfillmentType,
    deliveryMethod,
    orderType,
    search,
    page,
    limit,
  } = req.validated.query;

  const filter = {};
  if (orderStatus) filter.orderStatus = orderStatus;
  if (paymentStatus) filter["payment.status"] = paymentStatus;
  if (fulfillmentType) filter["items.fulfillmentType"] = fulfillmentType;
  if (deliveryMethod) filter.deliveryMethod = deliveryMethod;
  if (orderType) filter.orderType = orderType;

  if (search) {
    const regex = new RegExp(escapeRegex(search), "i");
    filter.$or = [
      { orderNumber: regex },
      { "payment.razorpayOrderId": regex },
      { "payment.razorpayPaymentId": regex },
    ];
  }

  const skip = (page - 1) * limit;

  const [items, total] = await Promise.all([
    Order.find(filter)
      .populate("userId", "name email phone")
      .populate("appointmentId", "date timeSlot status bayNumber")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Order.countDocuments(filter),
  ]);

  sendSuccess(res, {
    items: items.map(formatOrder),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
});

export const updateAdminOrderStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "INVALID_ID", "Invalid order id");
  }

  const { orderStatus } = req.body;
  const order = await Order.findById(id);
  if (!order) {
    throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found");
  }

  if (order.orderStatus !== orderStatus) {
    const allowed = ALLOWED_ORDER_TRANSITIONS[order.orderStatus] ?? [];
    if (!allowed.includes(orderStatus)) {
      throw new HttpError(
        409,
        "INVALID_STATUS_TRANSITION",
        `Cannot transition order from ${order.orderStatus} to ${orderStatus}`
      );
    }

    order.orderStatus = orderStatus;
    await order.save();
  }

  const populated = await Order.findById(order._id)
    .populate("userId", "name email phone")
    .populate("appointmentId", "date timeSlot status bayNumber")
    .lean();

  const responseData = { order: formatOrder(populated) };
  if (
    orderStatus === "CANCELLED" &&
    ["PAID", "PARTIALLY_REFUNDED"].includes(populated.payment?.status)
  ) {
    responseData.warning =
      "Order cancelled. Payment is not refunded and part stock is not restocked automatically; use the refund endpoint if a refund is required.";
  }

  sendSuccess(res, responseData);
});

export const refundAdminOrder = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "INVALID_ID", "Invalid order id");
  }

  const { amount, reason = "Admin initiated refund" } = req.body;

  // Pre-check amount against paid order before acquiring refund lock
  const existing = await Order.findById(id).lean();
  if (!existing) {
    throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found");
  }

  if (
    existing.payment?.status === "REFUNDED" ||
    existing.orderStatus === "REFUNDED"
  ) {
    throw new HttpError(409, "ALREADY_REFUNDED", "Order has already been refunded");
  }

  if (existing.payment?.refundStatus === "PENDING") {
    throw new HttpError(409, "REFUND_IN_PROGRESS", "A refund is already in progress for this order");
  }

  if (
    !["PAID", "PARTIALLY_REFUNDED"].includes(existing.payment?.status) ||
    !existing.payment?.razorpayPaymentId
  ) {
    throw new HttpError(
      409,
      "ORDER_NOT_PAID",
      "Only paid orders with a Razorpay payment ID can be refunded"
    );
  }

  const confirmedRefunded = existing.payment?.refundAmount ?? 0;
  const remainingRefundable = existing.grandTotal - confirmedRefunded;
  if (remainingRefundable <= 0) {
    throw new HttpError(409, "ALREADY_REFUNDED", "Order has already been fully refunded");
  }

  const refundAmount = amount ?? remainingRefundable;
  if (refundAmount > remainingRefundable) {
    throw new HttpError(
      400,
      "REFUND_AMOUNT_EXCEEDS_PAID",
      "Refund amount cannot exceed the remaining refundable paid amount"
    );
  }

  // Atomic lock prevents duplicate Razorpay refund calls on double-click/race
  const lockedOrder = await Order.findOneAndUpdate(
    {
      _id: id,
      "payment.status": { $in: ["PAID", "PARTIALLY_REFUNDED"] },
      orderStatus: { $ne: "REFUNDED" },
      "payment.refundStatus": { $ne: "PENDING" },
      $expr: {
        $lte: [
          { $add: [{ $ifNull: ["$payment.refundAmount", 0] }, refundAmount] },
          "$grandTotal",
        ],
      },
    },
    {
      $set: {
        "payment.refundStatus": "PENDING",
        "payment.pendingRefundAmount": refundAmount,
        "payment.refundReason": reason,
      },
    },
    { returnDocument: "after" }
  );

  if (!lockedOrder) {
    const latest = await Order.findById(id).lean();
    if (latest?.payment?.refundStatus === "PENDING") {
      throw new HttpError(
        409,
        "REFUND_IN_PROGRESS",
        "A refund is already in progress for this order"
      );
    }
    if (
      latest &&
      refundAmount > latest.grandTotal - (latest.payment?.refundAmount ?? 0)
    ) {
      throw new HttpError(
        400,
        "REFUND_AMOUNT_EXCEEDS_PAID",
        "Refund amount cannot exceed the remaining refundable paid amount"
      );
    }
    throw new HttpError(409, "ALREADY_REFUNDED", "Order has already been refunded");
  }

  let refund;
  try {
    refund = await createRazorpayRefund({
      paymentId: lockedOrder.payment.razorpayPaymentId,
      amount: refundAmount,
      notes: {
        orderNumber: lockedOrder.orderNumber,
        reason,
        initiatedBy: req.user.id,
      },
    });
  } catch (error) {
    await Order.updateOne(
      { _id: lockedOrder._id },
      {
        $set: {
          "payment.refundStatus": "FAILED",
          "payment.pendingRefundAmount": 0,
          "payment.failureReason": error?.message || "Refund initiation failed",
        },
      }
    );
    throw new HttpError(
      502,
      "REFUND_FAILED",
      "Failed to initiate refund with payment gateway"
    );
  }

  const isProcessed = refund?.status === "processed";
  const updateSet = {
    "payment.refundId": refund?.id,
    "payment.refundStatus": isProcessed ? "PROCESSED" : "PENDING",
    "payment.refundReason": reason,
  };

  if (isProcessed) {
    const newTotalRefunded = confirmedRefunded + refundAmount;
    const isFullRefund = newTotalRefunded >= lockedOrder.grandTotal;
    updateSet["payment.refundAmount"] = newTotalRefunded;
    updateSet["payment.pendingRefundAmount"] = 0;
    if (isFullRefund) {
      updateSet.orderStatus = "REFUNDED";
      updateSet["payment.status"] = "REFUNDED";
    } else {
      updateSet["payment.status"] = "PARTIALLY_REFUNDED";
    }
    updateSet["payment.refundedAt"] = lockedOrder.payment?.refundedAt || new Date();
  } else {
    updateSet["payment.pendingRefundAmount"] = refundAmount;
  }

  // Do not restock parts or release slots automatically on refund.
  const updatedOrder = await Order.findByIdAndUpdate(
    lockedOrder._id,
    { $set: updateSet },
    { returnDocument: "after" }
  )
    .populate("userId", "name email phone")
    .populate("appointmentId", "date timeSlot status bayNumber")
    .lean();

  sendSuccess(res, { order: formatOrder(updatedOrder) });
});
