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
let setRazorpayClientForTest;

function futureDateKolkata(daysAhead = 5) {
  const { date } = getKolkataNow();
  const [year, month, day] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + daysAhead));
  return dt.toISOString().slice(0, 10);
}

function signWebhook(rawBody, secret = RZP_WEBHOOK_SECRET) {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

async function seedSettings({ slotCapacity = 3, gstPercent = 18 } = {}) {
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
    operatingHours: { days: "Monday-Saturday", open: "09:00", close: "18:00" },
    slotCapacity,
    banners: [],
    gstPercent,
    defaultLaborCharge: 15000,
    serviceDepositAmount: 50000,
  });
}

async function createAndLoginUser(app, { email, role = "customer" }) {
  const password = "Password123!";
  const user = await User.create({
    name: role === "admin" ? "Admin" : "Customer",
    email,
    phone: "9876543210",
    passwordHash: await bcrypt.hash(password, 10),
    role,
  });

  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password });

  assert.equal(res.status, 200);
  return { token: res.body.data.accessToken, userId: user._id.toString() };
}

describe("Step 9 Security & Business-Rule Fixes", () => {
  before(async () => {
    process.env.JWT_ACCESS_SECRET = ACCESS_SECRET;
    process.env.JWT_REFRESH_SECRET = REFRESH_SECRET;
    process.env.RAZORPAY_KEY_ID = "rzp_test_key";
    process.env.RAZORPAY_KEY_SECRET = RZP_KEY_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = RZP_WEBHOOK_SECRET;

    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());

    ({ createApp } = await import("../src/app.js"));
    ({ Appointment } = await import("../src/models/Appointment.js"));
    ({ Order } = await import("../src/models/Order.js"));
    ({ Part } = await import("../src/models/Part.js"));
    ({ SiteSettings } = await import("../src/models/SiteSettings.js"));
    ({ SlotBooking } = await import("../src/models/SlotBooking.js"));
    ({ User } = await import("../src/models/User.js"));
    ({ WebhookEvent } = await import("../src/models/WebhookEvent.js"));
    ({ getKolkataNow } = await import("../src/services/slotService.js"));
    ({ setRazorpayClientForTest } = await import("../src/config/razorpay.js"));

    let orderSeq = 0;
    let refundSeq = 0;
    setRazorpayClientForTest({
      orders: {
        async create({ amount, receipt }) {
          orderSeq += 1;
          return {
            id: `order_rzp_rev_${orderSeq}`,
            amount,
            currency: "INR",
            receipt,
            status: "created",
          };
        },
      },
      payments: {
        async refund(paymentId, options) {
          refundSeq += 1;
          return {
            id: `rfnd_rev_${refundSeq}`,
            payment_id: paymentId,
            amount: options.amount,
            status: "pending",
          };
        },
      },
    });
  });

  after(async () => {
    setRazorpayClientForTest(null);
    await mongoose.disconnect();
    await replSet.stop();
  });

  beforeEach(async () => {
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

  it("rate limits POST /api/orders/checkout", async () => {
    const app = createApp({
      authRateLimitOptions: { max: 100 },
      checkoutRateLimitOptions: { limit: 2, windowMs: 60_000 },
    });
    await seedSettings();
    const { token } = await createAndLoginUser(app, {
      email: "rate-checkout@example.com",
    });

    const part = await Part.create({
      title: "Rate Part",
      slug: "rate-part",
      sku: "EV-RATE-1",
      category: "BRAKE",
      compatibility: ["GEN1_S1_PRO"],
      description: "Part",
      price: 50000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 10,
      reservedQty: 0,
      laborCharge: 0,
      isReplacementAvailable: false,
      isActive: true,
    });

    const payload = {
      items: [{ partId: part._id.toString(), qty: 1, fulfillmentType: "BUY" }],
      deliveryMethod: "PICKUP",
    };

    const r1 = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send(payload);
    assert.equal(r1.status, 201);

    const r2 = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send(payload);
    assert.equal(r2.status, 201);

    const r3 = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send(payload);
    assert.equal(r3.status, 429);
    assert.equal(r3.body.error.code, "RATE_LIMITED");
  });

  it("sorts parts by discounted finalPrice rather than base price", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings();

    // Base 200000 with 50% off -> finalPrice 100000 (cheapest)
    await Part.create({
      title: "Discounted 50% Part",
      slug: "discounted-50-part",
      sku: "EV-SORT-1",
      category: "BRAKE",
      compatibility: ["GEN1_S1_PRO"],
      description: "50% off",
      price: 200000,
      discountType: "PERCENT",
      discountValue: 50,
      quantity: 5,
      isActive: true,
    });

    // Base 150000 with NONE -> finalPrice 150000 (middle)
    await Part.create({
      title: "No Discount Part",
      slug: "no-discount-part",
      sku: "EV-SORT-2",
      category: "BRAKE",
      compatibility: ["GEN1_S1_PRO"],
      description: "Full price",
      price: 150000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 5,
      isActive: true,
    });

    // Base 250000 with FLAT 30000 -> finalPrice 220000 (most expensive)
    await Part.create({
      title: "Flat Discount Part",
      slug: "flat-discount-part",
      sku: "EV-SORT-3",
      category: "BRAKE",
      compatibility: ["GEN1_S1_PRO"],
      description: "Flat off",
      price: 250000,
      discountType: "FLAT",
      discountValue: 30000,
      quantity: 5,
      isActive: true,
    });

    const ascRes = await request(app).get("/api/parts?sort=price_asc");
    assert.equal(ascRes.status, 200);
    assert.deepEqual(
      ascRes.body.data.items.map((p) => p.sku),
      ["EV-SORT-1", "EV-SORT-2", "EV-SORT-3"]
    );

    const descRes = await request(app).get("/api/parts?sort=price_desc");
    assert.equal(descRes.status, 200);
    assert.deepEqual(
      descRes.body.data.items.map((p) => p.sku),
      ["EV-SORT-3", "EV-SORT-2", "EV-SORT-1"]
    );
  });

  it("warns when cancelling a PAID order, allows refund afterwards, and keeps partial refund statuses accurate", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings();
    const { token: custToken } = await createAndLoginUser(app, {
      email: "cust-cancel-paid@example.com",
    });
    const { token: adminToken } = await createAndLoginUser(app, {
      email: "admin-cancel-paid@example.com",
      role: "admin",
    });

    const part = await Part.create({
      title: "Controller",
      slug: "controller-rev-1",
      sku: "EV-CTL-REV-1",
      category: "CONTROLLER",
      compatibility: ["GEN1_S1_PRO"],
      description: "Controller",
      price: 100000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 5,
      reservedQty: 0,
      laborCharge: 0,
      isReplacementAvailable: false,
      isActive: true,
    });

    // Order 1: Paid, then cancelled by admin, then full refund
    const c1 = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        items: [{ partId: part._id.toString(), qty: 1, fulfillmentType: "BUY" }],
        deliveryMethod: "PICKUP",
      });
    const ord1 = c1.body.data.order;

    const cap1 = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_rev_1",
            order_id: ord1.payment.razorpayOrderId,
            amount: ord1.grandTotal,
            currency: "INR",
          },
        },
      },
    });
    await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(cap1))
      .set("x-razorpay-event-id", "evt_rev_cap_1")
      .send(cap1);

    const cancelPaidRes = await request(app)
      .patch(`/api/admin/orders/${ord1.id}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ orderStatus: "CANCELLED" });
    assert.equal(cancelPaidRes.status, 200);
    assert.equal(cancelPaidRes.body.data.order.orderStatus, "CANCELLED");
    assert.match(cancelPaidRes.body.data.warning, /not refunded.*not restocked/i);

    // Can still refund the cancelled PAID order
    const refundRes1 = await request(app)
      .post(`/api/admin/orders/${ord1.id}/refund`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "Cancelled order refund" });
    assert.equal(refundRes1.status, 200);

    // Order 2: Paid, then partial refund
    const c2 = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        items: [{ partId: part._id.toString(), qty: 1, fulfillmentType: "BUY" }],
        deliveryMethod: "PICKUP",
      });
    const ord2 = c2.body.data.order;

    const cap2 = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_rev_2",
            order_id: ord2.payment.razorpayOrderId,
            amount: ord2.grandTotal,
            currency: "INR",
          },
        },
      },
    });
    await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(cap2))
      .set("x-razorpay-event-id", "evt_rev_cap_2")
      .send(cap2);

    const partialAmount = 20000;
    const partialRefundRes = await request(app)
      .post(`/api/admin/orders/${ord2.id}/refund`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amount: partialAmount, reason: "Partial goodwill refund" });
    assert.equal(partialRefundRes.status, 200);

    const whPartial = JSON.stringify({
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: "rfnd_rev_2",
            payment_id: "pay_rev_2",
            amount: partialAmount,
            currency: "INR",
          },
        },
      },
    });
    const whRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(whPartial))
      .set("x-razorpay-event-id", "evt_rev_rfnd_2")
      .send(whPartial);
    assert.equal(whRes.status, 200);

    const updatedOrd2 = await Order.findById(ord2.id).lean();
    assert.equal(updatedOrd2.orderStatus, "CONFIRMED");
    assert.equal(updatedOrd2.payment.status, "PARTIALLY_REFUNDED");
    assert.equal(updatedOrd2.payment.refundStatus, "PROCESSED");
    assert.equal(updatedOrd2.payment.refundAmount, partialAmount);

    // Dashboard revenue reflects net amount (ord1 still PAID until its webhook + ord2 net of partial refund)
    const dashRes = await request(app)
      .get("/api/admin/dashboard")
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(dashRes.status, 200);
    assert.equal(
      dashRes.body.data.revenue.totalPaise,
      ord1.grandTotal + (ord2.grandTotal - partialAmount)
    );
  });

  it("keeps order, payment, and slot consistent when cancelling appointments linked to pending or paid orders", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings({ slotCapacity: 2 });
    const { token: custToken } = await createAndLoginUser(app, {
      email: "cust-appt-link@example.com",
    });
    const { token: adminToken } = await createAndLoginUser(app, {
      email: "admin-appt-link@example.com",
      role: "admin",
    });

    const part = await Part.create({
      title: "Tyre",
      slug: "tyre-rev-1",
      sku: "EV-TYR-REV-1",
      category: "TYRE",
      compatibility: ["GEN1_S1_PRO"],
      description: "Tyre",
      price: 100000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 5,
      reservedQty: 0,
      laborCharge: 10000,
      isReplacementAvailable: true,
      isActive: true,
    });

    const date1 = futureDateKolkata(4);

    // 1. Linked to PAYMENT_PENDING order -> customer cancels appointment -> releases slot + part hold + cancels order
    const pendingCheckout = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${custToken}`)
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
          date: date1,
          timeSlot: "10:00-11:00",
        },
      });
    assert.equal(pendingCheckout.status, 201);
    const pendingOrder = pendingCheckout.body.data.order;
    const pendingApptId = pendingOrder.appointmentId;

    const custCancelPending = await request(app)
      .patch(`/api/appointments/${pendingApptId}/cancel`)
      .set("Authorization", `Bearer ${custToken}`);
    assert.equal(custCancelPending.status, 200);

    const partAfterPendingCancel = await Part.findById(part._id).lean();
    assert.equal(partAfterPendingCancel.reservedQty, 0);
    const orderAfterPendingCancel = await Order.findById(pendingOrder.id).lean();
    assert.equal(orderAfterPendingCancel.orderStatus, "CANCELLED");
    assert.equal(orderAfterPendingCancel.payment.status, "FAILED");
    const slotAfterPendingCancel = await SlotBooking.findOne({
      date: date1,
      timeSlot: "10:00-11:00",
    }).lean();
    assert.equal(slotAfterPendingCancel.bookedCount, 0);

    // 2. Linked to PAID order -> customer cannot self-cancel (409 LINKED_ORDER_PAID), admin cancel warns & keeps order intact
    const paidCheckout = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${custToken}`)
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
          date: date1,
          timeSlot: "11:00-12:00",
        },
      });
    assert.equal(paidCheckout.status, 201);
    const paidOrder = paidCheckout.body.data.order;
    const paidApptId = paidOrder.appointmentId;

    const capPaid = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_appt_link_2",
            order_id: paidOrder.payment.razorpayOrderId,
            amount: paidOrder.grandTotal,
            currency: "INR",
          },
        },
      },
    });
    await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(capPaid))
      .set("x-razorpay-event-id", "evt_appt_link_2")
      .send(capPaid);

    const custCancelPaid = await request(app)
      .patch(`/api/appointments/${paidApptId}/cancel`)
      .set("Authorization", `Bearer ${custToken}`);
    assert.equal(custCancelPaid.status, 409);
    assert.equal(custCancelPaid.body.error.code, "LINKED_ORDER_PAID");

    const adminCancelPaid = await request(app)
      .patch(`/api/admin/appointments/${paidApptId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "CANCELLED" });
    assert.equal(adminCancelPaid.status, 200);
    assert.match(adminCancelPaid.body.data.warning, /not automatically refunded/i);

    const slotAfterAdminCancel = await SlotBooking.findOne({
      date: date1,
      timeSlot: "11:00-12:00",
    }).lean();
    assert.equal(slotAfterAdminCancel.bookedCount, 0);
  });
});
