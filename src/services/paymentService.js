import mongoose from "mongoose";
import {
  createRazorpayRefund,
  getRazorpayKeySecret,
  getRazorpayWebhookSecret,
} from "../config/razorpay.js";
import { HttpError } from "../middlewares/errorHandler.js";
import { Appointment } from "../models/Appointment.js";
import { Order } from "../models/Order.js";
import { Part } from "../models/Part.js";
import { WebhookEvent } from "../models/WebhookEvent.js";
import {
  verifyPaymentSignature,
  verifyWebhookSignature,
} from "../utils/razorpaySignature.js";
import { reserveSlot } from "./slotService.js";

const HOLD_RELEASE_WAIT_MS = 50;
const HOLD_RELEASE_MAX_RETRIES = 10;

class HoldReleaseInProgressError extends Error {
  constructor() {
    super("Hold release is in progress");
    this.name = "HoldReleaseInProgressError";
  }
}

class LatePaymentReservationError extends Error {
  constructor(reason) {
    super(reason);
    this.name = "LatePaymentReservationError";
    this.reason = reason;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function tryFinalizeInTransaction({
  razorpayOrderId,
  razorpayPaymentId,
  amount,
  currency,
}) {
  const session = await mongoose.startSession();
  try {
    let result = null;
    await session.withTransaction(async () => {
      const order = await Order.findOne({
        "payment.razorpayOrderId": razorpayOrderId,
      }).session(session);

      if (!order) {
        throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found");
      }

      if (currency !== undefined && currency !== "INR") {
        throw new HttpError(
          400,
          "CURRENCY_MISMATCH",
          "Payment currency mismatch"
        );
      }

      if (amount !== undefined && amount !== order.grandTotal) {
        throw new HttpError(400, "AMOUNT_MISMATCH", "Payment amount mismatch");
      }

      if (
        ["PAID", "PARTIALLY_REFUNDED"].includes(order.payment.status) ||
        ["CONFIRMED", "PROCESSING", "READY", "COMPLETED"].includes(
          order.orderStatus
        )
      ) {
        result = { order, alreadyFinalized: true, refunded: false };
        return;
      }

      if (
        order.payment.status === "REFUNDED" ||
        order.orderStatus === "REFUNDED"
      ) {
        result = { order, alreadyFinalized: true, refunded: true };
        return;
      }

      if (order.orderStatus === "PAYMENT_PENDING") {
        for (const item of order.items) {
          const updatedPart = await Part.findOneAndUpdate(
            {
              _id: item.partId,
              quantity: { $gte: item.qty },
              reservedQty: { $gte: item.qty },
            },
            { $inc: { quantity: -item.qty, reservedQty: -item.qty } },
            { session, returnDocument: "after" }
          );

          if (!updatedPart) {
            throw new HttpError(
              409,
              "HOLD_CONSUMPTION_FAILED",
              "Failed to consume reserved part stock"
            );
          }
        }

        if (order.appointmentId) {
          await Appointment.findOneAndUpdate(
            { _id: order.appointmentId, status: "PENDING" },
            { $set: { status: "CONFIRMED" } },
            { session }
          );
        }

        order.orderStatus = "CONFIRMED";
        order.payment.status = "PAID";
        order.payment.razorpayPaymentId = razorpayPaymentId;
        order.payment.paidAt = new Date();
        order.payment.failureReason = undefined;
        await order.save({ session });

        result = { order, alreadyFinalized: false, refunded: false };
        return;
      }

      if (order.orderStatus === "CANCELLED") {
        if (order.holdReleasePending) {
          throw new HoldReleaseInProgressError();
        }

        for (const item of order.items) {
          const updatedPart = await Part.findOneAndUpdate(
            {
              _id: item.partId,
              isActive: true,
              $expr: {
                $gte: [{ $subtract: ["$quantity", "$reservedQty"] }, item.qty],
              },
            },
            { $inc: { quantity: -item.qty } },
            { session, returnDocument: "after" }
          );

          if (!updatedPart) {
            throw new LatePaymentReservationError(
              "LATE_PAYMENT_INSUFFICIENT_STOCK"
            );
          }
        }

        if (order.appointmentId) {
          const appt = await Appointment.findById(order.appointmentId).session(
            session
          );
          if (!appt) {
            throw new LatePaymentReservationError(
              "LATE_PAYMENT_APPOINTMENT_NOT_FOUND"
            );
          }

          if (appt.status === "CANCELLED") {
            try {
              await reserveSlot(appt.date, appt.timeSlot, { session });
            } catch (slotErr) {
              if (
                slotErr instanceof HttpError &&
                ["SLOT_FULL", "SLOT_IN_PAST", "SLOT_OUTSIDE_HOURS"].includes(
                  slotErr.code
                )
              ) {
                throw new LatePaymentReservationError(
                  `LATE_PAYMENT_${slotErr.code}`
                );
              }
              throw slotErr;
            }
            appt.status = "CONFIRMED";
            await appt.save({ session });
          } else if (appt.status === "PENDING") {
            appt.status = "CONFIRMED";
            await appt.save({ session });
          } else if (
            !["CONFIRMED", "IN_SERVICE", "READY", "COMPLETED"].includes(
              appt.status
            )
          ) {
            throw new LatePaymentReservationError(
              "LATE_PAYMENT_APPOINTMENT_NOT_ACTIVE"
            );
          }
        }

        order.orderStatus = "CONFIRMED";
        order.payment.status = "PAID";
        order.payment.razorpayPaymentId = razorpayPaymentId;
        order.payment.paidAt = new Date();
        order.payment.failureReason = undefined;
        await order.save({ session });

        result = {
          order,
          alreadyFinalized: false,
          refunded: false,
          latePaymentRecovered: true,
        };
        return;
      }

      throw new HttpError(
        409,
        "INVALID_ORDER_STATE",
        `Cannot finalize order in status ${order.orderStatus}`
      );
    });

    return result;
  } finally {
    await session.endSession();
  }
}

async function refundLatePayment({
  razorpayOrderId,
  razorpayPaymentId,
  reason,
}) {
  const order = await Order.findOne({
    "payment.razorpayOrderId": razorpayOrderId,
  });

  if (!order) {
    throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found");
  }

  if (order.payment.status === "REFUNDED" || order.orderStatus === "REFUNDED") {
    return { order, alreadyFinalized: true, refunded: true };
  }

  let refund;
  try {
    refund = await createRazorpayRefund({
      paymentId: razorpayPaymentId,
      amount: order.grandTotal,
      notes: {
        orderNumber: order.orderNumber,
        reason,
      },
    });
  } catch (error) {
    await Order.updateOne(
      { _id: order._id },
      {
        $set: {
          "payment.razorpayPaymentId": razorpayPaymentId,
          "payment.refundStatus": "FAILED",
          "payment.refundReason": reason,
          "payment.failureReason": error?.message || "Refund initiation failed",
        },
      }
    );
    throw new HttpError(
      502,
      "REFUND_FAILED",
      "Late payment could not be fulfilled and automatic refund failed"
    );
  }

  const refundStatus =
    refund?.status === "processed" ? "PROCESSED" : "PENDING";

  const updatedOrder = await Order.findOneAndUpdate(
    {
      _id: order._id,
      "payment.status": { $nin: ["PAID", "REFUNDED"] },
    },
    {
      $set: {
        orderStatus: "REFUNDED",
        "payment.status": "REFUNDED",
        "payment.razorpayPaymentId": razorpayPaymentId,
        "payment.refundId": refund?.id,
        "payment.refundStatus": refundStatus,
        "payment.refundReason": reason,
        "payment.refundedAt": new Date(),
      },
    },
    { returnDocument: "after" }
  );

  return {
    order: updatedOrder || order,
    alreadyFinalized: false,
    refunded: true,
    refundReason: reason,
  };
}

/**
 * Idempotently finalizes an order inside a MongoDB transaction.
 * Shared by POST /api/payments/verify and POST /api/webhooks/razorpay.
 */
export async function finalizeOrder({
  razorpayOrderId,
  razorpayPaymentId,
  amount,
  currency,
}) {
  for (let attempt = 0; attempt <= HOLD_RELEASE_MAX_RETRIES; attempt += 1) {
    try {
      return await tryFinalizeInTransaction({
        razorpayOrderId,
        razorpayPaymentId,
        amount,
        currency,
      });
    } catch (error) {
      if (error instanceof HoldReleaseInProgressError) {
        if (attempt === HOLD_RELEASE_MAX_RETRIES) {
          throw new HttpError(
            503,
            "HOLD_RELEASE_BUSY",
            "Order hold release is still in progress; please retry"
          );
        }
        await sleep(HOLD_RELEASE_WAIT_MS);
        continue;
      }

      if (error instanceof LatePaymentReservationError) {
        return refundLatePayment({
          razorpayOrderId,
          razorpayPaymentId,
          reason: error.reason,
        });
      }

      throw error;
    }
  }
}

export async function verifyAndFinalizePayment({
  userId,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
}) {
  const order = await Order.findOne({
    "payment.razorpayOrderId": razorpayOrderId,
  }).lean();

  if (!order) {
    throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found");
  }

  if (order.userId.toString() !== userId) {
    throw new HttpError(
      403,
      "FORBIDDEN",
      "You do not have permission to verify payment for this order"
    );
  }

  const secret = getRazorpayKeySecret();
  const isValid = verifyPaymentSignature({
    orderId: order.payment.razorpayOrderId,
    paymentId: razorpayPaymentId,
    signature: razorpaySignature,
    secret,
  });

  if (!isValid) {
    throw new HttpError(
      400,
      "INVALID_PAYMENT_SIGNATURE",
      "Invalid Razorpay payment signature"
    );
  }

  return finalizeOrder({
    razorpayOrderId: order.payment.razorpayOrderId,
    razorpayPaymentId,
  });
}

async function handlePaymentFailedEvent(paymentEntity) {
  if (!paymentEntity?.order_id) {
    return { handled: true, ignored: true };
  }

  const order = await Order.findOne({
    "payment.razorpayOrderId": paymentEntity.order_id,
  });

  if (!order) {
    return { handled: true, ignored: true };
  }

  // Never cancel an order on payment.failed so the customer can still retry.
  if (
    order.orderStatus === "PAYMENT_PENDING" &&
    order.payment.status !== "PAID" &&
    order.payment.status !== "REFUNDED"
  ) {
    const reason =
      paymentEntity.error_description ||
      paymentEntity.error_reason ||
      paymentEntity.error_code ||
      "Payment attempt failed";

    await Order.updateOne(
      {
        _id: order._id,
        orderStatus: "PAYMENT_PENDING",
        "payment.status": { $nin: ["PAID", "REFUNDED"] },
      },
      {
        $set: {
          "payment.razorpayPaymentId": paymentEntity.id || order.payment.razorpayPaymentId,
          "payment.failureReason": String(reason).slice(0, 240),
        },
      }
    );
  }

  return { handled: true, orderId: order._id.toString() };
}

async function handleRefundEvent(refundEntity, { succeeded }) {
  if (!refundEntity?.payment_id) {
    return { handled: true, ignored: true };
  }

  const order = await Order.findOne({
    "payment.razorpayPaymentId": refundEntity.payment_id,
  });

  if (!order) {
    return { handled: true, ignored: true };
  }

  if (refundEntity.currency && refundEntity.currency !== "INR") {
    throw new HttpError(400, "CURRENCY_MISMATCH", "Refund currency mismatch");
  }

  if (
    succeeded &&
    refundEntity.id &&
    order.payment.refundId === refundEntity.id &&
    order.payment.refundStatus === "PROCESSED"
  ) {
    return { handled: true, orderId: order._id.toString(), alreadyProcessed: true };
  }

  const confirmedSoFar = order.payment.refundAmount || 0;
  const remainingRefundable = Math.max(0, order.grandTotal - confirmedSoFar);
  const expectedAmount =
    order.payment.pendingRefundAmount > 0
      ? order.payment.pendingRefundAmount
      : remainingRefundable;

  if (
    typeof refundEntity.amount === "number" &&
    refundEntity.amount !== expectedAmount
  ) {
    throw new HttpError(400, "AMOUNT_MISMATCH", "Refund amount mismatch");
  }

  if (succeeded) {
    const refundedAmt =
      typeof refundEntity.amount === "number" ? refundEntity.amount : expectedAmount;
    const newTotalRefunded = Math.min(order.grandTotal, confirmedSoFar + refundedAmt);
    const isFullRefund = newTotalRefunded >= order.grandTotal;
    const updateSet = {
      "payment.status": isFullRefund ? "REFUNDED" : "PARTIALLY_REFUNDED",
      "payment.refundId": refundEntity.id,
      "payment.refundAmount": newTotalRefunded,
      "payment.pendingRefundAmount": 0,
      "payment.refundStatus": "PROCESSED",
      "payment.refundedAt": order.payment.refundedAt || new Date(),
    };
    if (isFullRefund) {
      updateSet.orderStatus = "REFUNDED";
    }

    await Order.updateOne({ _id: order._id }, { $set: updateSet });
  } else {
    await Order.updateOne(
      { _id: order._id },
      {
        $set: {
          "payment.refundId": refundEntity.id,
          "payment.refundStatus": "FAILED",
          "payment.pendingRefundAmount": 0,
          "payment.failureReason":
            refundEntity.error_reason || "Refund processing failed",
        },
      }
    );
  }

  return { handled: true, orderId: order._id.toString() };
}

export async function processRazorpayWebhook({
  rawBody,
  signature,
  eventId,
}) {
  const secret = getRazorpayWebhookSecret();
  if (!verifyWebhookSignature({ rawBody, signature, secret })) {
    throw new HttpError(
      400,
      "INVALID_WEBHOOK_SIGNATURE",
      "Invalid Razorpay webhook signature"
    );
  }

  if (!eventId || typeof eventId !== "string" || !eventId.trim()) {
    throw new HttpError(
      400,
      "MISSING_EVENT_ID",
      "Missing x-razorpay-event-id header"
    );
  }

  const normalizedEventId = eventId.trim();

  let payload;
  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Webhook body is not valid JSON");
  }

  const eventType = payload?.event;
  if (!eventType || typeof eventType !== "string") {
    throw new HttpError(
      400,
      "INVALID_WEBHOOK_PAYLOAD",
      "Webhook payload missing event type"
    );
  }

  let eventDoc = await WebhookEvent.findOne({ eventId: normalizedEventId });
  if (eventDoc?.processed) {
    return { received: true, duplicate: true, eventType };
  }

  if (!eventDoc) {
    try {
      eventDoc = await WebhookEvent.create({
        eventId: normalizedEventId,
        eventType,
        processed: false,
      });
    } catch (error) {
      if (error?.code === 11000) {
        eventDoc = await WebhookEvent.findOne({ eventId: normalizedEventId });
        if (eventDoc?.processed) {
          return { received: true, duplicate: true, eventType };
        }
      } else {
        throw error;
      }
    }
  }

  let outcome = { ignored: true };

  if (eventType === "payment.captured") {
    const paymentEntity = payload?.payload?.payment?.entity;
    if (!paymentEntity?.order_id || !paymentEntity?.id) {
      throw new HttpError(
        400,
        "INVALID_WEBHOOK_PAYLOAD",
        "Missing payment entity fields"
      );
    }

    const finalized = await finalizeOrder({
      razorpayOrderId: paymentEntity.order_id,
      razorpayPaymentId: paymentEntity.id,
      amount: paymentEntity.amount,
      currency: paymentEntity.currency,
    });
    outcome = {
      orderId: finalized.order._id.toString(),
      orderStatus: finalized.order.orderStatus,
      refunded: Boolean(finalized.refunded),
      alreadyFinalized: Boolean(finalized.alreadyFinalized),
    };
  } else if (eventType === "payment.failed") {
    outcome = await handlePaymentFailedEvent(payload?.payload?.payment?.entity);
  } else if (eventType === "refund.processed") {
    outcome = await handleRefundEvent(payload?.payload?.refund?.entity, {
      succeeded: true,
    });
  } else if (eventType === "refund.failed") {
    outcome = await handleRefundEvent(payload?.payload?.refund?.entity, {
      succeeded: false,
    });
  }

  await WebhookEvent.updateOne(
    { _id: eventDoc._id },
    {
      $set: {
        eventType,
        processed: true,
        processedAt: new Date(),
      },
    }
  );

  return {
    received: true,
    duplicate: false,
    eventType,
    ...outcome,
  };
}
