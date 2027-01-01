import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import bcrypt from "bcryptjs";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";

const ACCESS_SECRET = "test-access-secret-at-least-32-chars-long";
const REFRESH_SECRET = "test-refresh-secret-at-least-32-chars-long";
const RZP_KEY_SECRET = "test_rzp_key_secret_123456";
const RZP_WEBHOOK_SECRET = "test_rzp_webhook_secret_123456";

let replSet;
let createApp;
let Appointment;
let Order;
let Part;
let SiteSettings;
let SlotBooking;
let User;
let WebhookEvent;
let getKolkataNow;
let releaseExpiredHolds;
let setRazorpayClientForTest;

let refundCalls = [];

function futureDateKolkata(daysAhead = 5) {
  const { date } = getKolkataNow();
  const [year, month, day] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + daysAhead));
  return dt.toISOString().slice(0, 10);
}

function signPayment(orderId, paymentId, secret = RZP_KEY_SECRET) {
  return crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

function signWebhook(rawBody, secret = RZP_WEBHOOK_SECRET) {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

async function seedSettings({ gstPercent = 18, slotCapacity = 2 } = {}) {
  await SiteSettings.create({
    key: "default",
    centerName: "EV Care & Parts Hub",
    address: {
      line1: "12 Service Center Road",
      line2: "",
      city: "Bengaluru",
      state: "Karnataka",
      postalCode: "560001",
    },
    phone: "9876543210",
    operatingHours: {
      days: "Monday-Saturday",
      open: "09:00",
      close: "18:00",
    },
    slotCapacity,
    banners: [],
    gstPercent,
    defaultLaborCharge: 15000,
    serviceDepositAmount: 50000,
  });
}

async function createAndLoginCustomer(app, email) {
  const password = "Password123!";
  await User.create({
    name: "Customer",
    email,
    phone: "9876543210",
    passwordHash: await bcrypt.hash(password, 10),
    role: "customer",
    vehicles: [],
  });

  const res = await request(app).post("/api/auth/login").send({
    email,
    password,
  });
  return res.body.data.accessToken;
}

function installMockRazorpay({ refundShouldFail = false } = {}) {
  let seq = 0;
  let refundSeq = 0;
  refundCalls = [];

  setRazorpayClientForTest({
    orders: {
      async create({ amount, currency, receipt }) {
        seq += 1;
        return {
          id: `order_rzp_${seq}`,
          amount,
          currency,
          receipt,
        };
      },
    },
    payments: {
      async refund(paymentId, payload) {
        refundCalls.push({ paymentId, payload });
        if (refundShouldFail) {
          throw new Error("Razorpay refund error");
        }
        refundSeq += 1;
        return {
          id: `rfnd_${refundSeq}`,
          payment_id: paymentId,
          amount: payload.amount,
          status: "processed",
        };
      },
    },
  });
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.NODE_ENV = "test";
  process.env.PORT = "5002";
  process.env.CLIENT_URL = "http://localhost:5173";
  process.env.MONGODB_URI = replSet.getUri();
  process.env.JWT_ACCESS_SECRET = ACCESS_SECRET;
  process.env.JWT_REFRESH_SECRET = REFRESH_SECRET;
  process.env.RAZORPAY_KEY_ID = "rzp_test_key";
  process.env.RAZORPAY_KEY_SECRET = RZP_KEY_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = RZP_WEBHOOK_SECRET;

  await mongoose.connect(process.env.MONGODB_URI);

  ({ createApp } = await import("../src/app.js"));
  ({ Appointment } = await import("../src/models/Appointment.js"));
  ({ Order } = await import("../src/models/Order.js"));
  ({ Part } = await import("../src/models/Part.js"));
  ({ SiteSettings } = await import("../src/models/SiteSettings.js"));
  ({ SlotBooking } = await import("../src/models/SlotBooking.js"));
  ({ User } = await import("../src/models/User.js"));
  ({ WebhookEvent } = await import("../src/models/WebhookEvent.js"));
  ({ getKolkataNow } = await import("../src/services/slotService.js"));
  ({ releaseExpiredHolds } = await import("../src/jobs/holdReleaseJob.js"));
  ({ setRazorpayClientForTest } = await import("../src/config/razorpay.js"));

  await Promise.all([
    Appointment.init(),
    Order.init(),
    Part.init(),
    SiteSettings.init(),
    SlotBooking.init(),
    User.init(),
    WebhookEvent.init(),
  ]);
});

after(async () => {
  setRazorpayClientForTest(null);
  await mongoose.disconnect();
  if (replSet) {
    await replSet.stop();
  }
});

beforeEach(async () => {
  installMockRazorpay();
  await Promise.all([
    Appointment.deleteMany({}),
    Order.deleteMany({}),
    Part.deleteMany({}),
    SiteSettings.deleteMany({}),
    SlotBooking.deleteMany({}),
    User.deleteMany({}),
    WebhookEvent.deleteMany({}),
  ]);
});

describe("Payments Verify & Razorpay Webhooks API", () => {
  it("verifies signature in constant time, consumes holds, confirms appointment, and is idempotent", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings({ gstPercent: 18, slotCapacity: 2 });
    const token = await createAndLoginCustomer(app, "verify@example.com");

    const part = await Part.create({
      title: "Ola S1 Brake Pad",
      slug: "ola-s1-brake-pad",
      sku: "OLA-BP-101",
      category: "BRAKE",
      compatibility: ["GEN1_S1_PRO"],
      description: "Front brake pad",
      price: 100000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 5,
      reservedQty: 0,
      laborCharge: 20000,
      isReplacementAvailable: true,
      isActive: true,
    });

    const date = futureDateKolkata(5);
    const checkoutRes = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send({
        items: [
          {
            partId: part._id.toString(),
            qty: 2,
            fulfillmentType: "REPLACE_AT_CENTER",
          },
        ],
        deliveryMethod: "CENTER",
        appointment: {
          generation: "GEN2",
          model: "S1_PRO",
          serviceType: "INSTALLATION",
          date,
          timeSlot: "10:00-11:00",
        },
      });

    assert.equal(checkoutRes.status, 201);
    const { order, razorpay } = checkoutRes.body.data;
    const paymentId = "pay_verify_1";

    // Bad signature is rejected
    const badRes = await request(app)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${token}`)
      .send({
        razorpay_order_id: razorpay.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: "0".repeat(64),
      });

    assert.equal(badRes.status, 400);
    assert.equal(badRes.body.error.code, "INVALID_PAYMENT_SIGNATURE");

    // Valid signature finalizes order
    const verifyRes = await request(app)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${token}`)
      .send({
        razorpay_order_id: razorpay.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signPayment(razorpay.orderId, paymentId),
      });

    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.data.alreadyFinalized, false);
    assert.equal(verifyRes.body.data.order.orderStatus, "CONFIRMED");
    assert.equal(verifyRes.body.data.order.payment.status, "PAID");

    const updatedPart = await Part.findById(part._id).lean();
    assert.equal(updatedPart.quantity, 3);
    assert.equal(updatedPart.reservedQty, 0);

    const appt = await Appointment.findById(order.appointmentId).lean();
    assert.equal(appt.status, "CONFIRMED");

    // Second verify is idempotent
    const secondVerify = await request(app)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${token}`)
      .send({
        razorpay_order_id: razorpay.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signPayment(razorpay.orderId, paymentId),
      });

    assert.equal(secondVerify.status, 200);
    assert.equal(secondVerify.body.data.alreadyFinalized, true);

    const partAfterSecond = await Part.findById(part._id).lean();
    assert.equal(partAfterSecond.quantity, 3);
    assert.equal(partAfterSecond.reservedQty, 0);
  });

  it("handles webhook before verify, rejects bad webhook signature, dedupes duplicates, and allows retry after failure", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings({ gstPercent: 18, slotCapacity: 2 });
    const token = await createAndLoginCustomer(app, "webhook@example.com");

    const part = await Part.create({
      title: "EV Charger Cable",
      slug: "ev-charger-cable",
      sku: "EV-CHG-201",
      category: "CHARGER",
      compatibility: ["UNIVERSAL"],
      description: "Heavy duty cable",
      price: 50000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 4,
      reservedQty: 0,
      laborCharge: 0,
      isReplacementAvailable: false,
      isActive: true,
    });

    const checkoutRes = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send({
        items: [{ partId: part._id.toString(), qty: 1, fulfillmentType: "BUY" }],
        deliveryMethod: "PICKUP",
      });

    assert.equal(checkoutRes.status, 201);
    const { order, razorpay } = checkoutRes.body.data;
    const paymentId = "pay_wh_1";

    // Bad webhook signature
    const badRaw = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: razorpay.orderId,
            amount: order.grandTotal,
            currency: "INR",
          },
        },
      },
    });

    const badSigRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", "bad_signature")
      .set("x-razorpay-event-id", "evt_bad_sig")
      .send(badRaw);

    assert.equal(badSigRes.status, 400);
    assert.equal(badSigRes.body.error.code, "INVALID_WEBHOOK_SIGNATURE");

    // Processing failure (amount mismatch) must NOT block a retry with the same eventId
    const mismatchRaw = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: razorpay.orderId,
            amount: order.grandTotal + 100,
            currency: "INR",
          },
        },
      },
    });

    const mismatchRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(mismatchRaw))
      .set("x-razorpay-event-id", "evt_retry_1")
      .send(mismatchRaw);

    assert.equal(mismatchRes.status, 400);
    assert.equal(mismatchRes.body.error.code, "AMOUNT_MISMATCH");

    const failedEventDoc = await WebhookEvent.findOne({ eventId: "evt_retry_1" }).lean();
    assert.equal(failedEventDoc.processed, false);

    // Retry with same eventId and valid amount succeeds
    const validRaw = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: razorpay.orderId,
            amount: order.grandTotal,
            currency: "INR",
          },
        },
      },
    });

    const whRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(validRaw))
      .set("x-razorpay-event-id", "evt_retry_1")
      .send(validRaw);

    assert.equal(whRes.status, 200);
    assert.equal(whRes.body.data.duplicate, false);
    assert.equal(whRes.body.data.orderStatus, "CONFIRMED");

    // Duplicate webhook is deduped
    const dupRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(validRaw))
      .set("x-razorpay-event-id", "evt_retry_1")
      .send(validRaw);

    assert.equal(dupRes.status, 200);
    assert.equal(dupRes.body.data.duplicate, true);

    // Verify arriving AFTER webhook is idempotent
    const verifyAfterWh = await request(app)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${token}`)
      .send({
        razorpay_order_id: razorpay.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signPayment(razorpay.orderId, paymentId),
      });

    assert.equal(verifyAfterWh.status, 200);
    assert.equal(verifyAfterWh.body.data.alreadyFinalized, true);

    const updatedPart = await Part.findById(part._id).lean();
    assert.equal(updatedPart.quantity, 3);
    assert.equal(updatedPart.reservedQty, 0);
  });

  it("does not cancel an order on payment.failed so the customer can retry", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings({ gstPercent: 18, slotCapacity: 2 });
    const token = await createAndLoginCustomer(app, "retry@example.com");

    const part = await Part.create({
      title: "Controller Unit",
      slug: "controller-unit",
      sku: "EV-CTRL-301",
      category: "CONTROLLER",
      compatibility: ["GEN1_S1_PRO"],
      description: "48V controller",
      price: 250000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 2,
      reservedQty: 0,
      laborCharge: 0,
      isReplacementAvailable: false,
      isActive: true,
    });

    const checkoutRes = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send({
        items: [{ partId: part._id.toString(), qty: 1, fulfillmentType: "BUY" }],
        deliveryMethod: "PICKUP",
      });

    const { razorpay } = checkoutRes.body.data;

    const failedRaw = JSON.stringify({
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_failed_1",
            order_id: razorpay.orderId,
            error_description: "Insufficient funds",
          },
        },
      },
    });

    const failedRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(failedRaw))
      .set("x-razorpay-event-id", "evt_failed_1")
      .send(failedRaw);

    assert.equal(failedRes.status, 200);

    const orderAfterFail = await Order.findOne({
      "payment.razorpayOrderId": razorpay.orderId,
    }).lean();
    assert.equal(orderAfterFail.orderStatus, "PAYMENT_PENDING");
    assert.equal(orderAfterFail.payment.failureReason, "Insufficient funds");

    // Customer retries and succeeds
    const retryPaymentId = "pay_retry_ok";
    const verifyRes = await request(app)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${token}`)
      .send({
        razorpay_order_id: razorpay.orderId,
        razorpay_payment_id: retryPaymentId,
        razorpay_signature: signPayment(razorpay.orderId, retryPaymentId),
      });

    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.data.order.orderStatus, "CONFIRMED");
    assert.equal(verifyRes.body.data.order.payment.status, "PAID");
  });

  it("recovers late payment after expiry when stock and slot are still available", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings({ gstPercent: 18, slotCapacity: 1 });
    const token = await createAndLoginCustomer(app, "late-ok@example.com");

    const part = await Part.create({
      title: "Scooter Tyre",
      slug: "scooter-tyre",
      sku: "EV-TYRE-401",
      category: "TYRE",
      compatibility: ["GEN1_S1_PRO"],
      description: "Rear tyre",
      price: 120000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 2,
      reservedQty: 0,
      laborCharge: 10000,
      isReplacementAvailable: true,
      isActive: true,
    });

    const date = futureDateKolkata(6);
    const checkoutRes = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send({
        items: [
          {
            partId: part._id.toString(),
            qty: 1,
            fulfillmentType: "REPLACE_AT_CENTER",
          },
        ],
        deliveryMethod: "CENTER",
        appointment: {
          generation: "GEN2",
          model: "S1_PRO",
          serviceType: "INSTALLATION",
          date,
          timeSlot: "11:00-12:00",
        },
      });

    const { order, razorpay } = checkoutRes.body.data;

    // Expire and run hold release job
    await Order.updateOne(
      { _id: order.id },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } }
    );
    const released = await releaseExpiredHolds();
    assert.equal(released.releasedCount, 1);

    // Late payment arrives via webhook
    const paymentId = "pay_late_ok";
    const whRaw = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: razorpay.orderId,
            amount: order.grandTotal,
            currency: "INR",
          },
        },
      },
    });

    const whRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(whRaw))
      .set("x-razorpay-event-id", "evt_late_ok")
      .send(whRaw);

    assert.equal(whRes.status, 200);
    assert.equal(whRes.body.data.orderStatus, "CONFIRMED");
    assert.equal(whRes.body.data.refunded, false);
    assert.equal(refundCalls.length, 0);

    const updatedPart = await Part.findById(part._id).lean();
    assert.equal(updatedPart.quantity, 1);
    assert.equal(updatedPart.reservedQty, 0);

    const appt = await Appointment.findById(order.appointmentId).lean();
    assert.equal(appt.status, "CONFIRMED");
  });

  it("refunds and records reason when late payment arrives after expiry and stock is gone", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings({ gstPercent: 18, slotCapacity: 2 });
    const token1 = await createAndLoginCustomer(app, "late-fail1@example.com");
    const token2 = await createAndLoginCustomer(app, "late-fail2@example.com");

    const part = await Part.create({
      title: "Last Battery Pack",
      slug: "last-battery-pack",
      sku: "EV-BAT-501",
      category: "BATTERY",
      compatibility: ["GEN1_S1_PRO"],
      description: "4kWh pack",
      price: 500000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 1,
      reservedQty: 0,
      laborCharge: 0,
      isReplacementAvailable: false,
      isActive: true,
    });

    const checkout1 = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token1}`)
      .send({
        items: [{ partId: part._id.toString(), qty: 1, fulfillmentType: "BUY" }],
        deliveryMethod: "PICKUP",
      });

    const { order: order1, razorpay: rzp1 } = checkout1.body.data;

    // Expire and release
    await Order.updateOne(
      { _id: order1.id },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } }
    );
    await releaseExpiredHolds();

    // Another customer buys the last unit
    const checkout2 = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token2}`)
      .send({
        items: [{ partId: part._id.toString(), qty: 1, fulfillmentType: "BUY" }],
        deliveryMethod: "PICKUP",
      });
    assert.equal(checkout2.status, 201);

    // Late payment arrives for order1
    const paymentId = "pay_late_refund";
    const whRaw = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: rzp1.orderId,
            amount: order1.grandTotal,
            currency: "INR",
          },
        },
      },
    });

    const whRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(whRaw))
      .set("x-razorpay-event-id", "evt_late_refund")
      .send(whRaw);

    assert.equal(whRes.status, 200);
    assert.equal(whRes.body.data.refunded, true);
    assert.equal(whRes.body.data.orderStatus, "REFUNDED");
    assert.equal(refundCalls.length, 1);
    assert.equal(refundCalls[0].paymentId, paymentId);

    const refundedOrder = await Order.findById(order1.id).lean();
    assert.equal(refundedOrder.orderStatus, "REFUNDED");
    assert.equal(refundedOrder.payment.status, "REFUNDED");
    assert.equal(
      refundedOrder.payment.refundReason,
      "LATE_PAYMENT_INSUFFICIENT_STOCK"
    );
    assert.equal(refundedOrder.payment.refundStatus, "PROCESSED");
  });

  it("handles refund.processed and refund.failed webhooks", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings({ gstPercent: 18, slotCapacity: 2 });
    const token = await createAndLoginCustomer(app, "refund-wh@example.com");

    const part = await Part.create({
      title: "LED Headlamp",
      slug: "led-headlamp",
      sku: "EV-LED-601",
      category: "ELECTRICAL",
      compatibility: ["GEN1_S1_PRO"],
      description: "Headlamp assembly",
      price: 150000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 3,
      reservedQty: 0,
      laborCharge: 0,
      isReplacementAvailable: false,
      isActive: true,
    });

    const checkoutRes = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send({
        items: [{ partId: part._id.toString(), qty: 1, fulfillmentType: "BUY" }],
        deliveryMethod: "PICKUP",
      });

    const { order, razorpay } = checkoutRes.body.data;
    const paymentId = "pay_for_refund_wh";

    await request(app)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${token}`)
      .send({
        razorpay_order_id: razorpay.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signPayment(razorpay.orderId, paymentId),
      });

    // refund.failed
    const failRaw = JSON.stringify({
      event: "refund.failed",
      payload: {
        refund: {
          entity: {
            id: "rfnd_fail_1",
            payment_id: paymentId,
            amount: order.grandTotal,
            currency: "INR",
            error_reason: "bank_declined",
          },
        },
      },
    });

    const failRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(failRaw))
      .set("x-razorpay-event-id", "evt_rfnd_fail")
      .send(failRaw);

    assert.equal(failRes.status, 200);
    let updated = await Order.findById(order.id).lean();
    assert.equal(updated.payment.refundStatus, "FAILED");
    assert.equal(updated.orderStatus, "CONFIRMED");

    // refund.processed
    const procRaw = JSON.stringify({
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: "rfnd_ok_1",
            payment_id: paymentId,
            amount: order.grandTotal,
            currency: "INR",
          },
        },
      },
    });

    const procRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(procRaw))
      .set("x-razorpay-event-id", "evt_rfnd_ok")
      .send(procRaw);

    assert.equal(procRes.status, 200);
    updated = await Order.findById(order.id).lean();
    assert.equal(updated.orderStatus, "REFUNDED");
    assert.equal(updated.payment.status, "REFUNDED");
    assert.equal(updated.payment.refundStatus, "PROCESSED");
    assert.equal(updated.payment.refundId, "rfnd_ok_1");
  });
});
