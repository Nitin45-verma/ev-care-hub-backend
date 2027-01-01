import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import bcrypt from "bcryptjs";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";

const ACCESS_SECRET = "test-access-secret-at-least-32-chars-long";
const REFRESH_SECRET = "test-refresh-secret-at-least-32-chars-long";

let mongoServer;
let createApp;
let Appointment;
let Order;
let Part;
let Scooter;
let SiteSettings;
let User;

async function createAndLoginUser(app, { email, role }) {
  const password = "Password123!";
  const user = await User.create({
    name: role === "admin" ? "Admin User" : "Customer User",
    email,
    phone: "9876543210",
    passwordHash: await bcrypt.hash(password, 10),
    role,
    vehicles: [],
  });

  const res = await request(app).post("/api/auth/login").send({
    email,
    password,
  });
  return { token: res.body.data.accessToken, userId: user._id.toString() };
}

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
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
  ({ Part } = await import("../src/models/Part.js"));
  ({ Scooter } = await import("../src/models/Scooter.js"));
  ({ SiteSettings } = await import("../src/models/SiteSettings.js"));
  ({ User } = await import("../src/models/User.js"));

  await Promise.all([
    Appointment.init(),
    Order.init(),
    Part.init(),
    Scooter.init(),
    SiteSettings.init(),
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
    Part.deleteMany({}),
    Scooter.deleteMany({}),
    SiteSettings.deleteMany({}),
    User.deleteMany({}),
  ]);
});

describe("Scooters API & EV_RICKSHAW Scope Removal", () => {
  it("lists active scooters publicly with filters/sorting and serves detail by slug", async () => {
    const app = createApp();

    await Scooter.create([
      {
        name: "Ola S1 Pro",
        slug: "ola-s1-pro",
        brand: "Ola Electric",
        price: 13499900,
        colours: ["Matte White", "Jet Black"],
        rangeKm: 195,
        topSpeed: 120,
        chargingHours: 6.5,
        battery: "4 kWh Li-ion",
        availability: "IN_STOCK",
        isActive: true,
      },
      {
        name: "Ola S1 Air",
        slug: "ola-s1-air",
        brand: "Ola Electric",
        price: 10649900,
        colours: ["Neon"],
        rangeKm: 151,
        topSpeed: 90,
        chargingHours: 5,
        battery: "3 kWh Li-ion",
        availability: "PRE_ORDER",
        isActive: true,
      },
      {
        name: "Hidden Scooter",
        slug: "hidden-scooter",
        brand: "Ola Electric",
        price: 9000000,
        colours: ["Grey"],
        rangeKm: 120,
        topSpeed: 85,
        chargingHours: 4.5,
        battery: "2.5 kWh Li-ion",
        availability: "OUT_OF_STOCK",
        isActive: false,
      },
    ]);

    const listRes = await request(app).get(
      "/api/scooters?brand=Ola%20Electric&sort=price_asc"
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.pagination.total, 2);
    assert.equal(listRes.body.data.items[0].slug, "ola-s1-air");
    assert.equal(listRes.body.data.items[1].slug, "ola-s1-pro");

    const detailRes = await request(app).get("/api/scooters/ola-s1-pro");
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.scooter.rangeKm, 195);
    assert.equal(detailRes.body.data.scooter.topSpeed, 120);

    const hiddenRes = await request(app).get("/api/scooters/hidden-scooter");
    assert.equal(hiddenRes.status, 404);
  });

  it("allows admin CRUD on scooters and blocks guests/customers", async () => {
    const app = createApp();
    const { token: custToken } = await createAndLoginUser(app, {
      email: "cust-scooter@example.com",
      role: "customer",
    });
    const { token: adminToken } = await createAndLoginUser(app, {
      email: "admin-scooter@example.com",
      role: "admin",
    });

    const guestRes = await request(app).get("/api/admin/scooters");
    assert.equal(guestRes.status, 401);

    const custRes = await request(app)
      .post("/api/admin/scooters")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        name: "Ola S1 X",
        brand: "Ola Electric",
        price: 8999900,
        rangeKm: 151,
        topSpeed: 90,
        chargingHours: 5,
        battery: "3 kWh Li-ion",
      });
    assert.equal(custRes.status, 403);

    const createRes = await request(app)
      .post("/api/admin/scooters")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Ola S1 X+",
        brand: "Ola Electric",
        price: 9499900,
        colours: ["Red Velocity", "Liquid Silver"],
        rangeKm: 151,
        topSpeed: 90,
        chargingHours: 5,
        battery: "3 kWh Li-ion",
        availability: "IN_STOCK",
      });
    assert.equal(createRes.status, 201);
    const scooterId = createRes.body.data.scooter.id;
    assert.equal(createRes.body.data.scooter.slug, "ola-s1-x");

    const patchRes = await request(app)
      .patch(`/api/admin/scooters/${scooterId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ availability: "PRE_ORDER", price: 9699900 });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.data.scooter.availability, "PRE_ORDER");
    assert.equal(patchRes.body.data.scooter.price, 9699900);

    const deleteRes = await request(app)
      .delete(`/api/admin/scooters/${scooterId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(deleteRes.status, 200);
    assert.equal(deleteRes.body.data.scooter.isActive, false);

    const adminGetRes = await request(app)
      .get(`/api/admin/scooters/${scooterId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(adminGetRes.status, 200);
    assert.equal(adminGetRes.body.data.scooter.isActive, false);
  });

  it("rejects EV_RICKSHAW in validation/API while keeping legacy records readable", async () => {
    const app = createApp();
    const { token: custToken, userId: custId } = await createAndLoginUser(app, {
      email: "legacy-cust@example.com",
      role: "customer",
    });
    const { token: adminToken } = await createAndLoginUser(app, {
      email: "legacy-admin@example.com",
      role: "admin",
    });

    // Public/Admin parts filter rejects EV_RICKSHAW
    const partsFilterRes = await request(app).get("/api/parts?compatibility=EV_RICKSHAW");
    assert.equal(partsFilterRes.status, 400);
    assert.equal(partsFilterRes.body.error.code, "VALIDATION_ERROR");

    // Admin create part rejects EV_RICKSHAW
    const createPartRes = await request(app)
      .post("/api/admin/parts")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        title: "Rickshaw Axle",
        sku: "EC-AXL-999",
        category: "SUSPENSION",
        compatibility: ["EV_RICKSHAW"],
        description: "Legacy rickshaw axle",
        price: 150000,
      });
    assert.equal(createPartRes.status, 400);

    // Appointment create rejects invalid generation/model pair
    const createApptRes = await request(app)
      .post("/api/appointments")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        generation: "GEN1",
        model: "S1_X",
        serviceType: "ROUTINE",
        date: "2027-02-10",
        timeSlot: "10:00-11:00",
      });
    assert.equal(createApptRes.status, 400);

    // Legacy EV_RICKSHAW appointment & order remain readable and updatable
    const legacyAppt = await Appointment.create({
      userId: custId,
      vehicleType: "EV_RICKSHAW",
      model: "TreO",
      serviceType: "ROUTINE",
      date: "2026-12-10",
      timeSlot: "10:00-11:00",
      status: "CONFIRMED",
    });

    const myApptsRes = await request(app)
      .get("/api/appointments/my")
      .set("Authorization", `Bearer ${custToken}`);
    assert.equal(myApptsRes.status, 200);
    assert.equal(myApptsRes.body.data.items.length, 1);
    assert.equal(myApptsRes.body.data.items[0].vehicleType, "EV_RICKSHAW");

    const adminCompleteRes = await request(app)
      .patch(`/api/admin/appointments/${legacyAppt._id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "IN_SERVICE" });
    assert.equal(adminCompleteRes.status, 200);
    assert.equal(adminCompleteRes.body.data.appointment.status, "IN_SERVICE");
  });

  it("exposes 18:00-19:00 slot when closing time is 19:00", async () => {
    const app = createApp();
    await SiteSettings.create({
      key: "default",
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
      operatingHours: { days: "Monday-Saturday", open: "09:00", close: "19:00" },
      slotCapacity: 2,
      gstPercent: 18,
    });

    const res = await request(app).get("/api/slots?date=2027-02-15");
    assert.equal(res.status, 200);
    const slotNames = res.body.data.slots.map((s) => s.timeSlot);
    assert.ok(slotNames.includes("18:00-19:00"));
  });
});
