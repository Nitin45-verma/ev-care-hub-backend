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

let refundCalls = [];
let refundMockImpl = null;

function futureDateKolkata(daysAhead = 5) {
  const { date } = getKolkataNow();
  const [year, month, day] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + daysAhead));
  return dt.toISOString().slice(0, 10);
}

function signWebhook(rawBody, secret = RZP_WEBHOOK_SECRET) {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

async function seedSettings({
  open = "09:00",
  close = "18:00",
  slotCapacity = 2,
  gstPercent = 18,
  banners = [],
} = {}) {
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
    operatingHours: { days: "Monday-Saturday", open, close },
    slotCapacity,
    banners,
    gstPercent,
    defaultLaborCharge: 15000,
    serviceDepositAmount: 50000,
  });
}

async function createAndLoginUser(app, { email, role = "customer" }) {
  const password = "Password123!";
  const user = await User.create({
    name: role === "admin" ? "Admin User" : "Customer User",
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

describe("Admin & Settings API (Step 8)", () => {
  before(async () => {
    process.env.JWT_ACCESS_SECRET = ACCESS_SECRET;
    process.env.JWT_REFRESH_SECRET = REFRESH_SECRET;
    process.env.RAZORPAY_KEY_ID = "rzp_test_key";
    process.env.RAZORPAY_KEY_SECRET = RZP_KEY_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = RZP_WEBHOOK_SECRET;

    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
    });
    const uri = replSet.getUri();
    await mongoose.connect(uri);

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

    await Appointment.syncIndexes();

    let orderSeq = 0;
    let refundSeq = 0;
    setRazorpayClientForTest({
      orders: {
        async create({ amount, receipt }) {
          orderSeq += 1;
          return {
            id: `order_rzp_adm_${orderSeq}`,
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
          refundCalls.push({ paymentId, ...options });
          if (refundMockImpl) {
            return refundMockImpl(paymentId, options, refundSeq);
          }
          return {
            id: `rfnd_adm_${refundSeq}`,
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
    refundCalls = [];
    refundMockImpl = null;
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

  it("rejects guests (401) and customers (403) on every admin route", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    const { token: customerToken } = await createAndLoginUser(app, {
      email: "cust-rbac@example.com",
      role: "customer",
    });

    const fakeId = new mongoose.Types.ObjectId().toString();
    const endpoints = [
      ["get", "/api/admin/dashboard"],
      ["get", "/api/admin/appointments"],
      ["patch", `/api/admin/appointments/${fakeId}`],
      ["get", "/api/admin/orders"],
      ["patch", `/api/admin/orders/${fakeId}/status`],
      ["post", `/api/admin/orders/${fakeId}/refund`],
      ["get", "/api/admin/settings"],
      ["put", "/api/admin/settings"],
      ["get", "/api/admin/parts"],
      ["get", `/api/admin/parts/${fakeId}`],
      ["post", "/api/admin/parts"],
      ["patch", `/api/admin/parts/${fakeId}`],
      ["delete", `/api/admin/parts/${fakeId}`],
      ["post", "/api/admin/upload-image"],
      ["delete", "/api/admin/images/file_123"],
    ];

    for (const [method, path] of endpoints) {
      const guestRes = await request(app)[method](path);
      assert.equal(guestRes.status, 401, `Guest should get 401 on ${method} ${path}`);

      const custRes = await request(app)
        [method](path)
        .set("Authorization", `Bearer ${customerToken}`);
      assert.equal(custRes.status, 403, `Customer should get 403 on ${method} ${path}`);
    }
  });

  it("serves public safe settings on GET /api/settings and lets admin update settings", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings({
      banners: [
        {
          title: "Active Banner",
          subtitle: "Monsoon Checkup",
          imageUrl: "https://ik.imagekit.io/demo/active.jpg",
          fileId: "ik_active_1",
          href: "/book",
          isActive: true,
        },
        {
          title: "Hidden Banner",
          subtitle: "Draft",
          imageUrl: "https://ik.imagekit.io/demo/hidden.jpg",
          fileId: "ik_hidden_1",
          href: "/parts",
          isActive: false,
        },
      ],
    });

    const pubRes = await request(app).get("/api/settings");
    assert.equal(pubRes.status, 200);
    assert.equal(pubRes.body.success, true);
    assert.equal(pubRes.body.data.settings.centerName, "EV Care & Parts Hub");
    assert.equal(pubRes.body.data.settings.banners.length, 1);
    assert.equal(pubRes.body.data.settings.banners[0].title, "Active Banner");
    assert.equal(pubRes.body.data.settings.banners[0].fileId, undefined);
    assert.equal(pubRes.body.data.settings.key, undefined);

    const { token: adminToken } = await createAndLoginUser(app, {
      email: "admin-settings@example.com",
      role: "admin",
    });

    const adminGetRes = await request(app)
      .get("/api/admin/settings")
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(adminGetRes.status, 200);
    assert.equal(adminGetRes.body.data.settings.banners.length, 2);

    const putRes = await request(app)
      .put("/api/admin/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        centerName: "EV Care Flagship",
        address: {
          line1: "42 EV Plaza",
          line2: "Indiranagar",
          city: "Bengaluru",
          state: "Karnataka",
          postalCode: "560038",
        },
        phone: "9876501234",
        operatingHours: { days: "Mon-Sun", open: "08:00", close: "20:00" },
        slotCapacity: 4,
        banners: [],
        gstPercent: 18,
        defaultLaborCharge: 20000,
        serviceDepositAmount: 50000,
      });

    assert.equal(putRes.status, 200);
    assert.equal(putRes.body.data.settings.centerName, "EV Care Flagship");
    assert.equal(putRes.body.data.settings.slotCapacity, 4);
  });

  it("enforces appointment lifecycle, capacity-checked reschedule, and exclusive bay assignment", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings({ slotCapacity: 1 });

    const { token: custToken } = await createAndLoginUser(app, {
      email: "cust-appt@example.com",
      role: "customer",
    });
    const { token: adminToken } = await createAndLoginUser(app, {
      email: "admin-appt@example.com",
      role: "admin",
    });

    const date1 = futureDateKolkata(3);
    const date2 = futureDateKolkata(4);

    const appt1Res = await request(app)
      .post("/api/appointments")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        vehicleType: "OLA_S1",
        model: "Ola S1 Pro",
        serviceType: "ROUTINE",
        date: date1,
        timeSlot: "10:00-11:00",
      });
    assert.equal(appt1Res.status, 201);
    const appt1Id = appt1Res.body.data.appointment.id;

    // Fill date2 11:00-12:00 (capacity = 1)
    const appt2Res = await request(app)
      .post("/api/appointments")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        vehicleType: "OLA_S1",
        model: "Ola S1 Air",
        serviceType: "DIAGNOSTIC",
        date: date2,
        timeSlot: "11:00-12:00",
      });
    assert.equal(appt2Res.status, 201);
    const appt2Id = appt2Res.body.data.appointment.id;

    // Invalid lifecycle jump PENDING -> READY rejected
    const badJump = await request(app)
      .patch(`/api/admin/appointments/${appt1Id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "READY" });
    assert.equal(badJump.status, 409);
    assert.equal(badJump.body.error.code, "INVALID_STATUS_TRANSITION");

    // Valid transition PENDING -> CONFIRMED + bay 1 assignment
    const confirmRes = await request(app)
      .patch(`/api/admin/appointments/${appt1Id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "CONFIRMED", bayNumber: 1 });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.body.data.appointment.status, "CONFIRMED");
    assert.equal(confirmRes.body.data.appointment.bayNumber, 1);

    // Reschedule appt1 into full slot (date2 11:00-12:00) fails with 409 SLOT_FULL
    const fullResched = await request(app)
      .patch(`/api/admin/appointments/${appt1Id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ date: date2, timeSlot: "11:00-12:00" });
    assert.equal(fullResched.status, 409);
    assert.equal(fullResched.body.error.code, "SLOT_FULL");

    // Old slot still booked, appt1 unchanged
    const oldSlot = await SlotBooking.findOne({ date: date1, timeSlot: "10:00-11:00" }).lean();
    assert.equal(oldSlot.bookedCount, 1);

    // Reschedule appt1 to available slot (date2 14:00-15:00) succeeds and releases old slot
    const okResched = await request(app)
      .patch(`/api/admin/appointments/${appt1Id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ date: date2, timeSlot: "14:00-15:00" });
    assert.equal(okResched.status, 200);
    assert.equal(okResched.body.data.appointment.date, date2);
    assert.equal(okResched.body.data.appointment.timeSlot, "14:00-15:00");

    const releasedOld = await SlotBooking.findOne({ date: date1, timeSlot: "10:00-11:00" }).lean();
    assert.equal(releasedOld.bookedCount, 0);

    // Create appt3 in date2 14:00-15:00 (increase capacity first) and test bay double-use
    await SiteSettings.updateOne({ key: "default" }, { $set: { slotCapacity: 2 } });
    const appt3Res = await request(app)
      .post("/api/appointments")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        vehicleType: "OLA_S1",
        model: "Ola S1 Air",
        serviceType: "REPAIR",
        date: date2,
        timeSlot: "14:00-15:00",
      });
    assert.equal(appt3Res.status, 201);
    const appt3Id = appt3Res.body.data.appointment.id;

    const bayConflict = await request(app)
      .patch(`/api/admin/appointments/${appt3Id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ bayNumber: 1 });
    assert.equal(bayConflict.status, 409);
    assert.equal(bayConflict.body.error.code, "BAY_OCCUPIED");

    const bay2Ok = await request(app)
      .patch(`/api/admin/appointments/${appt3Id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ bayNumber: 2 });
    assert.equal(bay2Ok.status, 200);
    assert.equal(bay2Ok.body.data.appointment.bayNumber, 2);

    // Complete lifecycle on appt1: CONFIRMED -> IN_SERVICE -> READY -> COMPLETED
    for (const nextStatus of ["IN_SERVICE", "READY", "COMPLETED"]) {
      const stepRes = await request(app)
        .patch(`/api/admin/appointments/${appt1Id}`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: nextStatus });
      assert.equal(stepRes.status, 200);
      assert.equal(stepRes.body.data.appointment.status, nextStatus);
    }

    // Cannot transition from COMPLETED
    const afterComplete = await request(app)
      .patch(`/api/admin/appointments/${appt1Id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "CANCELLED" });
    assert.equal(afterComplete.status, 409);

    // List with filter
    const listRes = await request(app)
      .get(`/api/admin/appointments?status=COMPLETED&date=${date2}`)
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.items.length, 1);
    assert.equal(listRes.body.data.items[0].id, appt1Id);
    assert.ok(appt2Id);
  });

  it("filters orders by fulfillmentType, updates order status, and handles idempotent refunds without restock", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings({ slotCapacity: 3 });

    const { token: custToken } = await createAndLoginUser(app, {
      email: "cust-ord@example.com",
      role: "customer",
    });
    const { token: adminToken } = await createAndLoginUser(app, {
      email: "admin-ord@example.com",
      role: "admin",
    });

    const part = await Part.create({
      title: "Brake Pad",
      slug: "brake-pad-admin-test",
      sku: "EV-BRK-ADM-1",
      category: "BRAKE",
      vehicleType: "OLA_S1",
      description: "Brake pad",
      price: 100000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 5,
      reservedQty: 0,
      lowStockThreshold: 2,
      laborCharge: 15000,
      isReplacementAvailable: true,
      isActive: true,
    });

    // Order 1: BUY
    const buyCheckout = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        items: [{ partId: part._id.toString(), qty: 1, fulfillmentType: "BUY" }],
        deliveryMethod: "PICKUP",
      });
    assert.equal(buyCheckout.status, 201);
    const buyOrder = buyCheckout.body.data.order;

    // Order 2: REPLACE_AT_CENTER (paid)
    const replaceCheckout = await request(app)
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
          vehicleType: "OLA_S1",
          model: "Ola S1 Pro",
          serviceType: "INSTALLATION",
          date: futureDateKolkata(0),
          timeSlot: "17:00-18:00",
        },
      });
    // In case 17:00-18:00 is in the past depending on test clock, fall back to futureDateKolkata(2)
    let replaceOrder;
    if (replaceCheckout.status === 201) {
      replaceOrder = replaceCheckout.body.data.order;
    } else {
      const retryCheckout = await request(app)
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
            vehicleType: "OLA_S1",
            model: "Ola S1 Pro",
            serviceType: "INSTALLATION",
            date: futureDateKolkata(2),
            timeSlot: "11:00-12:00",
          },
        });
      assert.equal(retryCheckout.status, 201);
      replaceOrder = retryCheckout.body.data.order;
    }

    // Pay for replaceOrder via webhook
    const paymentId = "pay_admin_refund_1";
    const captureRaw = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: replaceOrder.payment.razorpayOrderId,
            amount: replaceOrder.grandTotal,
            currency: "INR",
          },
        },
      },
    });
    const capRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(captureRaw))
      .set("x-razorpay-event-id", "evt_adm_cap_1")
      .send(captureRaw);
    assert.equal(capRes.status, 200);

    // Filter by fulfillmentType
    const replaceList = await request(app)
      .get("/api/admin/orders?fulfillmentType=REPLACE_AT_CENTER")
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(replaceList.status, 200);
    assert.equal(replaceList.body.data.items.length, 1);
    assert.equal(replaceList.body.data.items[0].id, replaceOrder.id);

    const buyList = await request(app)
      .get("/api/admin/orders?fulfillmentType=BUY")
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(buyList.status, 200);
    assert.equal(buyList.body.data.items.length, 1);
    assert.equal(buyList.body.data.items[0].id, buyOrder.id);

    // Cannot move PAYMENT_PENDING order to CONFIRMED via admin status endpoint
    const badStatus = await request(app)
      .patch(`/api/admin/orders/${buyOrder.id}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ orderStatus: "CONFIRMED" });
    assert.equal(badStatus.status, 409);

    // Cannot refund unpaid order
    const unpaidRefund = await request(app)
      .post(`/api/admin/orders/${buyOrder.id}/refund`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "Customer requested" });
    assert.equal(unpaidRefund.status, 409);
    assert.equal(unpaidRefund.body.error.code, "ORDER_NOT_PAID");

    // Progress paid order status CONFIRMED -> PROCESSING
    const procRes = await request(app)
      .patch(`/api/admin/orders/${replaceOrder.id}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ orderStatus: "PROCESSING" });
    assert.equal(procRes.status, 200);
    assert.equal(procRes.body.data.order.orderStatus, "PROCESSING");

    // Refund amount > paid amount rejected
    const overRefund = await request(app)
      .post(`/api/admin/orders/${replaceOrder.id}/refund`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amount: replaceOrder.grandTotal + 1, reason: "Over" });
    assert.equal(overRefund.status, 400);
    assert.equal(overRefund.body.error.code, "REFUND_AMOUNT_EXCEEDS_PAID");

    // Concurrent double-click refund: only one calls Razorpay
    const stockBeforeRefund = (await Part.findById(part._id).lean()).quantity;

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/admin/orders/${replaceOrder.id}/refund`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ reason: "Double click test" }),
      request(app)
        .post(`/api/admin/orders/${replaceOrder.id}/refund`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ reason: "Double click test" }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    assert.equal(refundCalls.length, 1);

    // Webhook refund.processed completes refund
    const rfndRaw = JSON.stringify({
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: "rfnd_adm_1",
            payment_id: paymentId,
            amount: replaceOrder.grandTotal,
            currency: "INR",
          },
        },
      },
    });
    const rfndWh = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(rfndRaw))
      .set("x-razorpay-event-id", "evt_adm_rfnd_1")
      .send(rfndRaw);
    assert.equal(rfndWh.status, 200);

    const finalOrder = await Order.findById(replaceOrder.id).lean();
    assert.equal(finalOrder.orderStatus, "REFUNDED");
    assert.equal(finalOrder.payment.status, "REFUNDED");
    assert.equal(finalOrder.payment.refundStatus, "PROCESSED");

    // Must NOT restock automatically
    const stockAfterRefund = (await Part.findById(part._id).lean()).quantity;
    assert.equal(stockAfterRefund, stockBeforeRefund);
  });

  it("returns dashboard KPIs: revenue, pending appointments, low-stock parts, and today's replacement queue", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings({ slotCapacity: 3 });

    const { userId: custId } = await createAndLoginUser(app, {
      email: "cust-dash@example.com",
      role: "customer",
    });
    const { token: adminToken } = await createAndLoginUser(app, {
      email: "admin-dash@example.com",
      role: "admin",
    });

    const today = getKolkataNow().date;

    const lowPart = await Part.create({
      title: "Low Stock Charger",
      slug: "low-stock-charger",
      sku: "EV-LOW-1",
      category: "CHARGER",
      vehicleType: "UNIVERSAL",
      description: "Charger",
      price: 200000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 4,
      reservedQty: 2,
      lowStockThreshold: 2,
      laborCharge: 10000,
      isReplacementAvailable: true,
      isActive: true,
    });

    await Part.create({
      title: "Healthy Stock Tyre",
      slug: "healthy-stock-tyre",
      sku: "EV-OK-1",
      category: "TYRE",
      vehicleType: "OLA_S1",
      description: "Tyre",
      price: 150000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 10,
      reservedQty: 0,
      lowStockThreshold: 2,
      laborCharge: 0,
      isReplacementAvailable: false,
      isActive: true,
    });

    const todayAppt = await Appointment.create({
      userId: custId,
      vehicleType: "OLA_S1",
      model: "Ola S1 Pro",
      serviceType: "INSTALLATION",
      date: today,
      timeSlot: "11:00-12:00",
      status: "CONFIRMED",
    });

    await Appointment.create({
      userId: custId,
      vehicleType: "EV_RICKSHAW",
      model: "TreO",
      serviceType: "ROUTINE",
      date: futureDateKolkata(2),
      timeSlot: "10:00-11:00",
      status: "PENDING",
    });

    await Order.create({
      orderNumber: "ORD-PAID-1",
      userId: custId,
      orderType: "PARTS",
      items: [
        {
          partId: lowPart._id,
          title: lowPart.title,
          qty: 1,
          unitPrice: 200000,
          discountApplied: 0,
          laborCharge: 10000,
          fulfillmentType: "REPLACE_AT_CENTER",
        },
      ],
      subtotal: 200000,
      laborTotal: 10000,
      discountTotal: 0,
      taxTotal: 37800,
      grandTotal: 247800,
      deliveryMethod: "CENTER",
      appointmentId: todayAppt._id,
      payment: {
        provider: "RAZORPAY",
        razorpayOrderId: "order_dash_paid_1",
        razorpayPaymentId: "pay_dash_paid_1",
        status: "PAID",
        paidAt: new Date(),
      },
      orderStatus: "CONFIRMED",
    });

    await Order.create({
      orderNumber: "ORD-UNPAID-1",
      userId: custId,
      orderType: "PARTS",
      items: [
        {
          partId: lowPart._id,
          title: lowPart.title,
          qty: 1,
          unitPrice: 200000,
          discountApplied: 0,
          laborCharge: 0,
          fulfillmentType: "BUY",
        },
      ],
      subtotal: 200000,
      laborTotal: 0,
      discountTotal: 0,
      taxTotal: 36000,
      grandTotal: 236000,
      deliveryMethod: "PICKUP",
      payment: {
        provider: "RAZORPAY",
        razorpayOrderId: "order_dash_unpaid_1",
        status: "CREATED",
      },
      orderStatus: "PAYMENT_PENDING",
    });

    const dashRes = await request(app)
      .get("/api/admin/dashboard")
      .set("Authorization", `Bearer ${adminToken}`);

    assert.equal(dashRes.status, 200);
    const dash = dashRes.body.data;
    assert.equal(dash.revenue.totalPaise, 247800);
    assert.equal(dash.revenue.orderCount, 1);
    assert.equal(dash.pendingAppointments.count, 1);
    assert.equal(dash.lowStockParts.count, 1);
    assert.equal(dash.lowStockParts.items[0].sku, "EV-LOW-1");
    assert.equal(dash.lowStockParts.items[0].availableStock, 2);
    assert.equal(dash.todaysReplacementQueue.date, today);
    assert.equal(dash.todaysReplacementQueue.count, 1);
    assert.equal(dash.todaysReplacementQueue.items[0].orderNumber, "ORD-PAID-1");
  });

  it("returns a single part by id on GET /api/admin/parts/:id (including inactive) and validates id", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    const { token: adminToken } = await createAndLoginUser(app, {
      email: "admin-part-get@example.com",
      role: "admin",
    });

    const part = await Part.create({
      title: "Hidden Controller",
      slug: "hidden-controller",
      sku: "EC-CTL-099",
      category: "CONTROLLER",
      vehicleType: "OLA_S1",
      description: "Inactive part",
      price: 199900,
      discountType: "NONE",
      discountValue: 0,
      quantity: 4,
      lowStockThreshold: 1,
      laborCharge: 15000,
      isReplacementAvailable: true,
      isActive: false,
    });

    const badRes = await request(app)
      .get("/api/admin/parts/not-an-id")
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(badRes.status, 400);
    assert.equal(badRes.body.error.code, "INVALID_ID");

    const missingRes = await request(app)
      .get(`/api/admin/parts/${new mongoose.Types.ObjectId().toString()}`)
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(missingRes.status, 404);

    const okRes = await request(app)
      .get(`/api/admin/parts/${part._id.toString()}`)
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.data.part.sku, "EC-CTL-099");
    assert.equal(okRes.body.data.part.isActive, false);
  });

  it("supports a second partial refund safely without exceeding the paid amount", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    await seedSettings({ gstPercent: 18, slotCapacity: 2 });

    const { token: custToken } = await createAndLoginUser(app, {
      email: "cust-multi-refund@example.com",
      role: "customer",
    });
    const { token: adminToken } = await createAndLoginUser(app, {
      email: "admin-multi-refund@example.com",
      role: "admin",
    });

    const part = await Part.create({
      title: "Battery Pack",
      slug: "battery-pack-multi-refund",
      sku: "EV-BAT-MR-1",
      category: "BATTERY",
      vehicleType: "OLA_S1",
      description: "Battery pack",
      price: 100000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 5,
      reservedQty: 0,
      lowStockThreshold: 1,
      laborCharge: 0,
      isReplacementAvailable: false,
      isActive: true,
    });

    const checkoutRes = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        items: [{ partId: part._id.toString(), qty: 1, fulfillmentType: "BUY" }],
        deliveryMethod: "PICKUP",
      });
    assert.equal(checkoutRes.status, 201);
    const order = checkoutRes.body.data.order;
    const paidTotal = order.grandTotal; // 118000

    const paymentId = "pay_multi_refund_1";
    const captureRaw = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: order.payment.razorpayOrderId,
            amount: paidTotal,
            currency: "INR",
          },
        },
      },
    });
    const capRes = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(captureRaw))
      .set("x-razorpay-event-id", "evt_mr_cap_1")
      .send(captureRaw);
    assert.equal(capRes.status, 200);

    // 1st partial refund: 30,000 paise (mock Razorpay returns status: "pending")
    const firstAmt = 30000;
    const r1 = await request(app)
      .post(`/api/admin/orders/${order.id}/refund`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amount: firstAmt, reason: "First partial refund" });
    assert.equal(r1.status, 200);

    const wh1Raw = JSON.stringify({
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: "rfnd_mr_1",
            payment_id: paymentId,
            amount: firstAmt,
            currency: "INR",
          },
        },
      },
    });
    const wh1 = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(wh1Raw))
      .set("x-razorpay-event-id", "evt_mr_rfnd_1")
      .send(wh1Raw);
    assert.equal(wh1.status, 200);

    let dbOrder = await Order.findById(order.id).lean();
    assert.equal(dbOrder.payment.status, "PARTIALLY_REFUNDED");
    assert.equal(dbOrder.payment.refundAmount, firstAmt);
    assert.equal(dbOrder.payment.refundStatus, "PROCESSED");

    // Attempt exceeding remaining refundable (paidTotal - firstAmt + 1) -> 400
    const remaining = paidTotal - firstAmt;
    const overSecond = await request(app)
      .post(`/api/admin/orders/${order.id}/refund`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amount: remaining + 1, reason: "Too much" });
    assert.equal(overSecond.status, 400);
    assert.equal(overSecond.body.error.code, "REFUND_AMOUNT_EXCEEDS_PAID");

    // 2nd partial refund: 40,000 paise
    const secondAmt = 40000;
    const r2 = await request(app)
      .post(`/api/admin/orders/${order.id}/refund`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amount: secondAmt, reason: "Second partial refund" });
    assert.equal(r2.status, 200);

    // Concurrent 3rd refund while 2nd is PENDING -> 409 REFUND_IN_PROGRESS
    const whilePending = await request(app)
      .post(`/api/admin/orders/${order.id}/refund`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amount: 10000, reason: "While pending" });
    assert.equal(whilePending.status, 409);
    assert.equal(whilePending.body.error.code, "REFUND_IN_PROGRESS");

    const wh2Raw = JSON.stringify({
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: "rfnd_mr_2",
            payment_id: paymentId,
            amount: secondAmt,
            currency: "INR",
          },
        },
      },
    });
    const wh2 = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(wh2Raw))
      .set("x-razorpay-event-id", "evt_mr_rfnd_2")
      .send(wh2Raw);
    assert.equal(wh2.status, 200);

    dbOrder = await Order.findById(order.id).lean();
    assert.equal(dbOrder.payment.status, "PARTIALLY_REFUNDED");
    assert.equal(dbOrder.payment.refundAmount, firstAmt + secondAmt);
    assert.equal(dbOrder.orderStatus, "CONFIRMED");

    // Final refund of exact remaining balance (without specifying amount) -> REFUNDED
    const finalRemaining = paidTotal - firstAmt - secondAmt;
    const r3 = await request(app)
      .post(`/api/admin/orders/${order.id}/refund`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "Final remainder" });
    assert.equal(r3.status, 200);

    const wh3Raw = JSON.stringify({
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: "rfnd_mr_3",
            payment_id: paymentId,
            amount: finalRemaining,
            currency: "INR",
          },
        },
      },
    });
    const wh3 = await request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(wh3Raw))
      .set("x-razorpay-event-id", "evt_mr_rfnd_3")
      .send(wh3Raw);
    assert.equal(wh3.status, 200);

    dbOrder = await Order.findById(order.id).lean();
    assert.equal(dbOrder.payment.status, "REFUNDED");
    assert.equal(dbOrder.orderStatus, "REFUNDED");
    assert.equal(dbOrder.payment.refundAmount, paidTotal);

    // Any further refund is rejected with 409 ALREADY_REFUNDED
    const afterFull = await request(app)
      .post(`/api/admin/orders/${order.id}/refund`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amount: 100, reason: "Extra" });
    assert.equal(afterFull.status, 409);
    assert.equal(afterFull.body.error.code, "ALREADY_REFUNDED");
  });

  it("saves announcements in admin settings and exposes only active announcements publicly", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    const { token: adminToken } = await createAndLoginUser(app, {
      email: "admin-ann@example.com",
      role: "admin",
    });

    const putRes = await request(app)
      .put("/api/admin/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        centerName: "EV Care Hub",
        address: {
          line1: "Plot 12, EV Park",
          line2: "",
          city: "Bengaluru",
          state: "Karnataka",
          postalCode: "560001",
        },
        phone: "9876543210",
        operatingHours: { days: "Mon-Sat", open: "09:00", close: "18:00" },
        slotCapacity: 3,
        banners: [],
        announcements: [
          {
            title: "Sunday Battery Camp",
            message: "Free health checkup for Ola S1 scooters.",
            href: "/appointments",
            isActive: true,
          },
          {
            title: "Draft Holiday Notice",
            message: "Hidden from public",
            href: "",
            isActive: false,
          },
        ],
        gstPercent: 18,
        defaultLaborCharge: 15000,
        serviceDepositAmount: 50000,
      });

    assert.equal(putRes.status, 200);
    assert.equal(putRes.body.data.settings.announcements.length, 2);

    const pubRes = await request(app).get("/api/settings");
    assert.equal(pubRes.status, 200);
    assert.equal(pubRes.body.data.settings.announcements.length, 1);
    assert.equal(pubRes.body.data.settings.announcements[0].title, "Sunday Battery Camp");
  });

  it("saves and exposes extraPhones, instagram, and mapsUrl and rejects invalid values", async () => {
    const app = createApp({ authRateLimitOptions: { max: 100 } });
    const { token: adminToken } = await createAndLoginUser(app, {
      email: "admin-brand@example.com",
      role: "admin",
    });

    const basePayload = {
      centerName: "ElectroFix EV Care",
      address: {
        line1: "Plot No 4, Vijay Singh Pathik Nagar, Jan Path",
        line2: "Vikas Nagar, Pratik Nagar, Jhotwara",
        city: "Jaipur",
        state: "Rajasthan",
        postalCode: "302012",
      },
      phone: "9529948612",
      extraPhones: ["7300072777", "6375920306"],
      instagram: "https://www.instagram.com/electrofix_ev_care",
      mapsUrl: "https://maps.google.com/?q=Jaipur",
      operatingHours: { days: "Monday-Saturday", open: "09:00", close: "19:00" },
      slotCapacity: 2,
      banners: [],
      announcements: [],
      gstPercent: 18,
      defaultLaborCharge: 15000,
      serviceDepositAmount: 0,
    };

    const putRes = await request(app)
      .put("/api/admin/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send(basePayload);

    assert.equal(putRes.status, 200);
    assert.deepEqual(putRes.body.data.settings.extraPhones, ["7300072777", "6375920306"]);
    assert.equal(
      putRes.body.data.settings.instagram,
      "https://www.instagram.com/electrofix_ev_care"
    );
    assert.equal(putRes.body.data.settings.mapsUrl, "https://maps.google.com/?q=Jaipur");

    const pubRes = await request(app).get("/api/settings");
    assert.equal(pubRes.status, 200);
    assert.deepEqual(pubRes.body.data.settings.extraPhones, ["7300072777", "6375920306"]);
    assert.equal(
      pubRes.body.data.settings.instagram,
      "https://www.instagram.com/electrofix_ev_care"
    );
    assert.equal(pubRes.body.data.settings.mapsUrl, "https://maps.google.com/?q=Jaipur");

    const badPhoneRes = await request(app)
      .put("/api/admin/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ ...basePayload, extraPhones: ["12345"] });
    assert.equal(badPhoneRes.status, 400);

    const badIgRes = await request(app)
      .put("/api/admin/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ ...basePayload, instagram: "not-a-url" });
    assert.equal(badIgRes.status, 400);

    const badMapsRes = await request(app)
      .put("/api/admin/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ ...basePayload, mapsUrl: "javascript:alert(1)" });
    assert.equal(badMapsRes.status, 400);
  });
});
