import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import bcrypt from "bcryptjs";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";

const ACCESS_SECRET = "test-access-secret-at-least-32-chars-long";
const REFRESH_SECRET = "test-refresh-secret-at-least-32-chars-long";

let mongoServer;
let createApp;
let Appointment;
let Order;
let SiteSettings;
let SlotBooking;
let User;
let getKolkataNow;

function futureDateKolkata(daysAhead = 5) {
  const { date } = getKolkataNow();
  const [year, month, day] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + daysAhead));
  return dt.toISOString().slice(0, 10);
}

async function seedSettings({
  open = "09:00",
  close = "18:00",
  slotCapacity = 3,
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
    operatingHours: {
      days: "Monday-Saturday",
      open,
      close,
    },
    slotCapacity,
    banners: [],
    gstPercent: 18,
    defaultLaborCharge: 15000,
    serviceDepositAmount: 0,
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

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  process.env.NODE_ENV = "test";
  process.env.PORT = "5001";
  process.env.CLIENT_URL = "http://localhost:5173";
  process.env.MONGODB_URI = mongoServer.getUri();
  process.env.JWT_ACCESS_SECRET = ACCESS_SECRET;
  process.env.JWT_REFRESH_SECRET = REFRESH_SECRET;

  await mongoose.connect(process.env.MONGODB_URI);

  ({ createApp } = await import("../src/app.js"));
  ({ Appointment } = await import("../src/models/Appointment.js"));
  ({ Order } = await import("../src/models/Order.js"));
  ({ SiteSettings } = await import("../src/models/SiteSettings.js"));
  ({ SlotBooking } = await import("../src/models/SlotBooking.js"));
  ({ User } = await import("../src/models/User.js"));
  ({ getKolkataNow } = await import("../src/services/slotService.js"));

  await Promise.all([
    Appointment.init(),
    Order.init(),
    SiteSettings.init(),
    SlotBooking.init(),
    User.init(),
  ]);
});

after(async () => {
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  await Promise.all([
    Appointment.deleteMany({}),
    Order.deleteMany({}),
    SiteSettings.deleteMany({}),
    SlotBooking.deleteMany({}),
    User.deleteMany({}),
  ]);
});

describe("Slots & Appointments API", () => {
  it("returns remaining capacity per slot based on operatingHours and slotCapacity, and blocks past dates", async () => {
    const app = createApp();
    await seedSettings({ open: "09:00", close: "12:00", slotCapacity: 3 });

    const targetDate = futureDateKolkata(3);
    await SlotBooking.create({
      date: targetDate,
      timeSlot: "10:00-11:00",
      bookedCount: 2,
    });

    const res = await request(app).get(`/api/slots?date=${targetDate}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.timezone, "Asia/Kolkata");
    assert.equal(res.body.data.slots.length, 3);

    const slotMap = new Map(
      res.body.data.slots.map((s) => [s.timeSlot, s])
    );
    assert.equal(slotMap.get("09:00-10:00").remainingCapacity, 3);
    assert.equal(slotMap.get("09:00-10:00").available, true);
    assert.equal(slotMap.get("10:00-11:00").remainingCapacity, 1);
    assert.equal(slotMap.get("11:00-12:00").remainingCapacity, 3);
    assert.equal(slotMap.has("14:00-15:00"), false);

    const pastDate = futureDateKolkata(-2);
    const pastRes = await request(app).get(`/api/slots?date=${pastDate}`);
    assert.equal(pastRes.status, 200);
    assert.ok(pastRes.body.data.slots.every((s) => s.isPast && !s.available && s.remainingCapacity === 0));

    const badDateRes = await request(app).get("/api/slots?date=2026-02-31");
    assert.equal(badDateRes.status, 400);
  });

  it("allows exactly 3 of 20 parallel bookings when slotCapacity is 3", async () => {
    const app = createApp();
    await seedSettings({ open: "09:00", close: "18:00", slotCapacity: 3 });

    const token = await createAndLoginCustomer(app, "parallel@example.com");
    const targetDate = futureDateKolkata(4);

    const requests = Array.from({ length: 20 }, (_, i) =>
      request(app)
        .post("/api/appointments")
        .set("Authorization", `Bearer ${token}`)
        .send({
          vehicleType: "OLA_S1",
          model: `S1 Pro #${i + 1}`,
          serviceType: "ROUTINE",
          date: targetDate,
          timeSlot: "10:00-11:00",
        })
    );

    const responses = await Promise.all(requests);
    const succeeded = responses.filter((r) => r.status === 201);
    const slotFull = responses.filter(
      (r) => r.status === 409 && r.body.error.code === "SLOT_FULL"
    );

    assert.equal(succeeded.length, 3);
    assert.equal(slotFull.length, 17);

    const booking = await SlotBooking.findOne({
      date: targetDate,
      timeSlot: "10:00-11:00",
    }).lean();
    assert.equal(booking.bookedCount, 3);

    const slotsRes = await request(app).get(`/api/slots?date=${targetDate}`);
    const slot = slotsRes.body.data.slots.find(
      (s) => s.timeSlot === "10:00-11:00"
    );
    assert.equal(slot.remainingCapacity, 0);
    assert.equal(slot.available, false);
  });

  it("enforces ownership, past-slot rejection, and single slot release on cancel", async () => {
    const app = createApp();
    await seedSettings({ open: "09:00", close: "18:00", slotCapacity: 2 });

    const user1Token = await createAndLoginCustomer(app, "user1@example.com");
    const user2Token = await createAndLoginCustomer(app, "user2@example.com");
    const targetDate = futureDateKolkata(6);

    const pastBookRes = await request(app)
      .post("/api/appointments")
      .set("Authorization", `Bearer ${user1Token}`)
      .send({
        vehicleType: "EV_RICKSHAW",
        model: "E-Ride",
        serviceType: "DIAGNOSTIC",
        date: futureDateKolkata(-1),
        timeSlot: "10:00-11:00",
      });
    assert.equal(pastBookRes.status, 400);
    assert.equal(pastBookRes.body.error.code, "SLOT_IN_PAST");

    const createRes = await request(app)
      .post("/api/appointments")
      .set("Authorization", `Bearer ${user1Token}`)
      .send({
        vehicleType: "OLA_S1",
        model: "S1 Air",
        serviceType: "REPAIR",
        date: targetDate,
        timeSlot: "11:00-12:00",
        notes: "Brake noise",
      });
    assert.equal(createRes.status, 201);
    const apptId = createRes.body.data.appointment.id;

    // User 2 cannot see User 1's appointment or cancel it
    const user2List = await request(app)
      .get("/api/appointments/my")
      .set("Authorization", `Bearer ${user2Token}`);
    assert.equal(user2List.status, 200);
    assert.equal(user2List.body.data.items.length, 0);

    const user2Cancel = await request(app)
      .patch(`/api/appointments/${apptId}/cancel`)
      .set("Authorization", `Bearer ${user2Token}`);
    assert.equal(user2Cancel.status, 403);

    const user1List = await request(app)
      .get("/api/appointments/my")
      .set("Authorization", `Bearer ${user1Token}`);
    assert.equal(user1List.status, 200);
    assert.equal(user1List.body.data.items.length, 1);

    // Concurrent double-cancel by User 1 releases slot once only
    const [cancelA, cancelB] = await Promise.all([
      request(app)
        .patch(`/api/appointments/${apptId}/cancel`)
        .set("Authorization", `Bearer ${user1Token}`),
      request(app)
        .patch(`/api/appointments/${apptId}/cancel`)
        .set("Authorization", `Bearer ${user1Token}`),
    ]);

    const cancelStatuses = [cancelA.status, cancelB.status].sort();
    assert.deepEqual(cancelStatuses, [200, 409]);

    const booking = await SlotBooking.findOne({
      date: targetDate,
      timeSlot: "11:00-12:00",
    }).lean();
    assert.equal(booking.bookedCount, 0);
  });

  it("includes linkedOrder and sets canCancel=false with reason when appointment is linked to a paid order", async () => {
    const app = createApp();
    await seedSettings();
    const userToken = await createAndLoginCustomer(app, "paid-appt@example.com");
    const targetDate = futureDateKolkata(5);

    const createRes = await request(app)
      .post("/api/appointments")
      .set("Authorization", `Bearer ${userToken}`)
      .send({
        vehicleType: "OLA_S1",
        model: "Ola S1 Pro",
        serviceType: "INSTALLATION",
        date: targetDate,
        timeSlot: "10:00-11:00",
      });
    assert.equal(createRes.status, 201);
    const apptId = createRes.body.data.appointment.id;

    // Before paid order: canCancel is true
    const beforeList = await request(app)
      .get("/api/appointments/my")
      .set("Authorization", `Bearer ${userToken}`);
    assert.equal(beforeList.status, 200);
    assert.equal(beforeList.body.data.items[0].canCancel, true);
    assert.equal(beforeList.body.data.items[0].linkedOrder, null);

    // Link a paid order
    const apptDoc = await Appointment.findById(apptId).lean();
    const paidOrder = await Order.create({
      orderNumber: "EV-PAID-APPT-1",
      userId: apptDoc.userId,
      orderType: "SERVICE_DEPOSIT",
      items: [],
      subtotal: 50000,
      laborTotal: 0,
      discountTotal: 0,
      taxTotal: 0,
      grandTotal: 50000,
      deliveryMethod: "CENTER",
      appointmentId: apptDoc._id,
      orderStatus: "CONFIRMED",
      payment: {
        provider: "RAZORPAY",
        razorpayOrderId: "order_paid_appt_1",
        razorpayPaymentId: "pay_paid_appt_1",
        status: "PAID",
      },
    });
    await Appointment.findByIdAndUpdate(apptId, {
      linkedOrderId: paidOrder._id,
      status: "CONFIRMED",
    });

    const afterList = await request(app)
      .get("/api/appointments/my")
      .set("Authorization", `Bearer ${userToken}`);
    assert.equal(afterList.status, 200);
    const item = afterList.body.data.items[0];
    assert.equal(item.canCancel, false);
    assert.ok(item.cannotCancelReason);
    assert.equal(item.linkedOrder.orderNumber, "EV-PAID-APPT-1");
    assert.equal(item.linkedOrder.paymentStatus, "PAID");
  });
});
