import { z } from "zod";

export const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().trim().min(1, "razorpay_order_id is required").max(64),
  razorpay_payment_id: z.string().trim().min(1, "razorpay_payment_id is required").max(64),
  razorpay_signature: z.string().trim().min(1, "razorpay_signature is required").max(256),
});
