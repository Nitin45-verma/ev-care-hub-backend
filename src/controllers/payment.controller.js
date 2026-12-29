import {
  processRazorpayWebhook,
  verifyAndFinalizePayment,
} from "../services/paymentService.js";
import { sendError, sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

function formatOrder(doc) {
  const plain = typeof doc?.toObject === "function" ? doc.toObject() : { ...doc };
  return {
    ...plain,
    id: plain._id ? plain._id.toString() : plain.id,
  };
}

export const verifyPayment = asyncHandler(async (req, res) => {
  const result = await verifyAndFinalizePayment({
    userId: req.user.id,
    razorpayOrderId: req.body.razorpay_order_id,
    razorpayPaymentId: req.body.razorpay_payment_id,
    razorpaySignature: req.body.razorpay_signature,
  });

  sendSuccess(res, {
    order: formatOrder(result.order),
    alreadyFinalized: Boolean(result.alreadyFinalized),
    refunded: Boolean(result.refunded),
    refundReason: result.refundReason ?? null,
  });
});

export const handleRazorpayWebhook = asyncHandler(async (req, res) => {
  if (!Buffer.isBuffer(req.body)) {
    sendError(
      res,
      500,
      "RAW_BODY_MISSING",
      "Webhook body was parsed before the raw-body middleware"
    );
    return;
  }

  const signature = req.get("x-razorpay-signature");
  const eventId = req.get("x-razorpay-event-id");

  const result = await processRazorpayWebhook({
    rawBody: req.body,
    signature,
    eventId,
  });

  sendSuccess(res, result);
});
