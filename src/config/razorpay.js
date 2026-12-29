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
