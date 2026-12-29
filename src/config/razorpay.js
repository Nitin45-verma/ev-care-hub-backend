import Razorpay from "razorpay";
import { HttpError } from "../middlewares/errorHandler.js";

let cachedClient = null;
let testClientOverride = null;

export function setRazorpayClientForTest(client) {
  testClientOverride = client;
}

export function getRazorpayKeyId() {
  if (testClientOverride) {
    return process.env.RAZORPAY_KEY_ID?.trim() || "rzp_test_mock_key";
  }
  return process.env.RAZORPAY_KEY_ID?.trim() || "";
}

export function getRazorpayKeySecret() {
  const secret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!secret) {
    throw new HttpError(
      500,
      "RAZORPAY_NOT_CONFIGURED",
      "Razorpay key secret is not configured"
    );
  }
  return secret;
}

export function getRazorpayWebhookSecret() {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!secret) {
    throw new HttpError(
      500,
      "RAZORPAY_WEBHOOK_NOT_CONFIGURED",
      "Razorpay webhook secret is not configured"
    );
  }
  return secret;
}

export function getRazorpayClient() {
  if (testClientOverride) {
    return testClientOverride;
  }

  if (cachedClient) {
    return cachedClient;
  }

  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();

  if (!keyId || !keySecret) {
    throw new HttpError(
      500,
      "RAZORPAY_NOT_CONFIGURED",
      "Razorpay environment variables are not configured"
    );
  }

  cachedClient = new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  });

  return cachedClient;
}

export async function createRazorpayOrder({ amount, receipt, notes = {} }) {
  const client = getRazorpayClient();
  return client.orders.create({
    amount,
    currency: "INR",
    receipt,
    notes,
  });
}

export async function createRazorpayRefund({ paymentId, amount, notes = {} }) {
  const client = getRazorpayClient();
  return client.payments.refund(paymentId, {
    amount,
    notes,
  });
}
