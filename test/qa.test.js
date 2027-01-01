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
    name: "QA Customer",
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
  assert.equal(res.status, 200);
  return res.body.data.accessToken;
}

function installMockRazorpay() {
  let seq = 0;
  let refundSeq = 0;
  refundCalls = [];

  setRazorpayClientForTest({
    orders: {
      async create({ amount, currency, receipt }) {
        seq += 1;
        return {
          id: `order_rzp_qa_${seq}`,
          amount,
          currency,
          receipt,
        };
      },
    },
    payments: {
      async refund(paymentId, { amount, notes }) {
        refundSeq += 1;
        refundCalls.push({ paymentId, amount, notes });
        return {
          id: `rfnd_qa_${refundSeq}`,
          payment_id: paymentId,
          amount,
          status: "processed",
        };
      },
    },
  });
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
  });

  process.env.NODE_ENV = "test";
  process.env.PORT = "5001";
  process.env.CLIENT_URL = "http://localhost:5173";
  process.env.MONGODB_URI = replSet.getUri();
  process.env.JWT_ACCESS_SECRET = ACCESS_SECRET;
  process.env.JWT_REFRESH_SECRET = REFRESH_SECRET;
  process.env.RAZORPAY_KEY_ID = "rzp_test_qa_key";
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

describe("Step 16A QA Edge-Case Scenarios", () => {
  it("handles mixed cart (BUY + REPLACE_AT_CENTER) with shared appointment, per-item labor, and GST", async () => {
    const app = createApp();
    await seedSettings({ gstPercent: 18, slotCapacity: 2 });
    const token = await createAndLoginCustomer(app, "mixed@example.com");
    const targetDate = futureDateKolkata(5);

    const buyPart = await Part.create({
      title: "Cabin Floor Mat",
      slug: "cabin-floor-mat",
      sku: "EC-ACC-101",
      category: "BODY",
      compatibility: ["GEN1_S1_PRO"],
      description: "Rubber floor mat",
      price: 50000,
      discountType: "PERCENT",
      discountValue: 10, // 45000 each
      quantity: 5,
      reservedQty: 0,
      lowStockThreshold: 1,
      laborCharge: 10000, // should NOT apply for BUY
      isReplacementAvailable: true,
    });

    const replacePartA = await Part.create({
      title: "Rear Brake Shoe",
      slug: "rear-brake-shoe",
      sku: "EC-BRK-102",
      category: "BRAKE",
      compatibility: ["GEN1_S1_PRO"],
      description: "Brake shoe",
      price: 80000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 4,
      reservedQty: 0,
      lowStockThreshold: 1,
      laborCharge: 15000,
      isReplacementAvailable: true,
    });

    const replacePartB = await Part.create({
      title: "Throttle Grip",
      slug: "throttle-grip",
      sku: "EC-ELC-103",
      category: "ELECTRICAL",
      compatibility: ["GEN1_S1_PRO"],
      description: "Throttle assembly",
      price: 120000,
      discountType: "FLAT",
      discountValue: 20000, // 100000
      quantity: 3,
      reservedQty: 0,
      lowStockThreshold: 1,
      laborCharge: 20000,
      isReplacementAvailable: true,
    });

    const checkoutRes = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send({
        items: [
          { partId: buyPart._id.toString(), qty: 2, fulfillmentType: "BUY" },
          {
            partId: replacePartA._id.toString(),
            qty: 1,
            fulfillmentType: "REPLACE_AT_CENTER",
          },
          {
            partId: replacePartB._id.toString(),
            qty: 1,
            fulfillmentType: "REPLACE_AT_CENTER",
          },
        ],
        deliveryMethod: "CENTER",
        appointment: {
          generation: "GEN2",
          model: "S1_PRO",
          serviceType: "INSTALLATION",
          date: targetDate,
          timeSlot: "10:00-11:00",
        },
      });

    assert.equal(checkoutRes.status, 201);
    const order = checkoutRes.body.data.order;
    // Discounted parts: (45000 * 2) + 80000 + 100000 = 270000
    // Labor: 0 (BUY) + 15000 + 20000 = 35000
    // Subtotal before discount = (50000*2) + 80000 + 120000 = 300000, discount = 30000
    // Taxable = 270000 + 35000 = 305000
    // GST 18% of 305000 = 54900
    // Grand total = 359900
    assert.equal(order.subtotal, 300000);
    assert.equal(order.discountTotal, 30000);
    assert.equal(order.laborTotal, 35000);
    assert.equal(order.taxTotal, 54900);
    assert.equal(order.grandTotal, 359900);
    assert.equal(order.items[0].fulfillmentType, "BUY");
    assert.equal(order.items[0].laborCharge, 0);
    assert.equal(order.items[1].laborCharge, 15000);
    assert.equal(order.items[2].laborCharge, 20000);

    // Only one shared appointment should be created
    assert.equal(await Appointment.countDocuments({}), 1);
    assert.ok(order.appointmentId);

    // Capture via webhook and verify stock consumption + appointment confirmation
    const rawBody = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_qa_mixed_1",
            order_id: order.payment.razorpayOrderId,
            amount: order.grandTotal,
          },
        },
      },
    });
    const whRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("x-razorpay-signature", signWebhook(rawBody))
      .set("x-razorpay-event-id", "evt_qa_mixed_1")
      .set("Content-Type", "application/json")
      .send(rawBody);

    assert.equal(whRes.status, 200);

    const updatedBuy = await Part.findById(buyPart._id);
    const updatedA = await Part.findById(replacePartA._id);
    const updatedB = await Part.findById(replacePartB._id);
    assert.equal(updatedBuy.quantity, 3);
    assert.equal(updatedBuy.reservedQty, 0);
    assert.equal(updatedA.quantity, 3);
    assert.equal(updatedA.reservedQty, 0);
    assert.equal(updatedB.quantity, 2);
    assert.equal(updatedB.reservedQty, 0);

    const appt = await Appointment.findById(order.appointmentId);
    assert.equal(appt.status, "CONFIRMED");
  });

  it("prevents double-booking when parallel REPLACE_AT_CENTER checkouts race for the last slot and rolls back stock", async () => {
    const app = createApp();
    await seedSettings({ gstPercent: 18, slotCapacity: 1 });
    const targetDate = futureDateKolkata(6);

    const part = await Part.create({
      title: "Race Brake Pad",
      slug: "race-brake-pad",
      sku: "EC-BRK-RACE",
      category: "BRAKE",
      compatibility: ["GEN1_S1_PRO"],
      description: "Brake pad",
      price: 50000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 10,
      reservedQty: 0,
      lowStockThreshold: 2,
      laborCharge: 10000,
      isReplacementAvailable: true,
    });

    const tokens = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        createAndLoginCustomer(app, `slotrace${i}@example.com`)
      )
    );

    const responses = await Promise.all(
      tokens.map((token) =>
        request(app)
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
              date: targetDate,
              timeSlot: "11:00-12:00",
            },
          })
      )
    );

    const created = responses.filter((r) => r.status === 201);
    const conflicts = responses.filter((r) => r.status === 409);

    assert.equal(created.length, 1);
    assert.equal(conflicts.length, 4);

    const slot = await SlotBooking.findOne({
      date: targetDate,
      timeSlot: "11:00-12:00",
    });
    assert.equal(slot.bookedCount, 1);
    assert.equal(await Appointment.countDocuments({}), 1);

    const reloadedPart = await Part.findById(part._id);
    assert.equal(reloadedPart.reservedQty, 1);
    assert.equal(reloadedPart.quantity, 10);
  });

  it("refunds and records reason when late payment arrives after expiry and the service slot is now full", async () => {
    const app = createApp();
    await seedSettings({ gstPercent: 18, slotCapacity: 1 });
    const token1 = await createAndLoginCustomer(app, "late-slot1@example.com");
    const token2 = await createAndLoginCustomer(app, "late-slot2@example.com");
    const targetDate = futureDateKolkata(7);

    const part = await Part.create({
      title: "LED Indicator",
      slug: "led-indicator",
      sku: "EC-ELC-SLOT",
      category: "ELECTRICAL",
      compatibility: ["GEN1_S1_PRO"],
      description: "LED indicator",
      price: 40000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 5,
      reservedQty: 0,
      lowStockThreshold: 1,
      laborCharge: 10000,
      isReplacementAvailable: true,
    });

    // Customer 1 checks out REPLACE_AT_CENTER
    const res1 = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token1}`)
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
          date: targetDate,
          timeSlot: "14:00-15:00",
        },
      });
    assert.equal(res1.status, 201);
    const order1 = res1.body.data.order;

    // Expire the hold and release it
    await Order.updateOne(
      { _id: order1.id },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } }
    );
    await releaseExpiredHolds();

    // Customer 2 takes the only slot at 14:00-15:00
    const appt2Res = await request(app)
      .post("/api/appointments")
      .set("Authorization", `Bearer ${token2}`)
      .send({
        generation: "GEN2",
        model: "S1_PRO",
        serviceType: "ROUTINE",
        date: targetDate,
        timeSlot: "14:00-15:00",
      });
    assert.equal(appt2Res.status, 201);

    // Late payment webhook arrives for Customer 1's expired order
    const rawBody = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_qa_late_slot_1",
            order_id: order1.payment.razorpayOrderId,
            amount: order1.grandTotal,
          },
        },
      },
    });
    const whRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("x-razorpay-signature", signWebhook(rawBody))
      .set("x-razorpay-event-id", "evt_qa_late_slot_1")
      .set("Content-Type", "application/json")
      .send(rawBody);

    assert.equal(whRes.status, 200);
    assert.equal(refundCalls.length, 1);
    assert.equal(refundCalls[0].amount, order1.grandTotal);

    const reloadedOrder1 = await Order.findById(order1.id);
    assert.equal(reloadedOrder1.orderStatus, "REFUNDED");
    assert.equal(reloadedOrder1.payment.status, "REFUNDED");
    assert.ok(reloadedOrder1.payment.refundReason);

    const reloadedPart = await Part.findById(part._id);
    assert.equal(reloadedPart.quantity, 5);
    assert.equal(reloadedPart.reservedQty, 0);
  });
});
