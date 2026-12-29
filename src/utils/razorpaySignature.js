import crypto from "node:crypto";

function timingSafeHexEqual(expectedHex, providedSignature) {
  if (typeof providedSignature !== "string" || providedSignature.length === 0) {
    return false;
  }

  const normalizedProvided = providedSignature.trim().toLowerCase();
  const expectedBuf = Buffer.from(expectedHex, "utf8");
  const providedBuf = Buffer.from(normalizedProvided, "utf8");

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Verifies Razorpay Checkout signature: HMAC-SHA256 of `${orderId}|${paymentId}`.
 */
export function verifyPaymentSignature({ orderId, paymentId, signature, secret }) {
  if (!orderId || !paymentId || !secret) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  return timingSafeHexEqual(expected, signature);
}

/**
 * Verifies Razorpay Webhook signature over raw request body bytes.
 */
export function verifyWebhookSignature({ rawBody, signature, secret }) {
  if (!Buffer.isBuffer(rawBody) || !secret) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");

  return timingSafeHexEqual(expected, signature);
}
