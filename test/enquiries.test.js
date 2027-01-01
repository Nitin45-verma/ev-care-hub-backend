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
let Enquiry;
let Scooter;
let User;

async function createAndLoginUser(app, { email, role }) {
  const password = "Password123!";
  await User.create({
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
  ({ Enquiry } = await import("../src/models/Enquiry.js"));
  ({ Scooter } = await import("../src/models/Scooter.js"));
  ({ User } = await import("../src/models/User.js"));

  await Promise.all([Enquiry.init(), Scooter.init(), User.init()]);
});

after(async () => {
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  await Promise.all([
    Enquiry.deleteMany({}),
    Scooter.deleteMany({}),
    User.deleteMany({}),
  ]);
});

describe("Enquiries API", () => {
  it("validates public enquiry & test-ride creation and allows admin list/update", async () => {
    const app = createApp();
    const custToken = await createAndLoginUser(app, {
      email: "cust-enq@example.com",
      role: "customer",
    });
    const adminToken = await createAndLoginUser(app, {
      email: "admin-enq@example.com",
      role: "admin",
    });

    const scooter = await Scooter.create({
      name: "Ola S1 Pro",
      slug: "ola-s1-pro",
      brand: "Ola Electric",
      price: 13499900,
      colours: ["Matte White"],
      rangeKm: 195,
      topSpeed: 120,
      chargingHours: 6.5,
      battery: "4 kWh Li-ion",
      availability: "IN_STOCK",
      isActive: true,
    });

    // TEST_RIDE without preferredDate -> 400
    const badTestRide = await request(app).post("/api/enquiries").send({
      type: "TEST_RIDE",
      name: "Rohan Verma",
      phone: "9876543210",
      scooterId: scooter._id.toString(),
    });
    assert.equal(badTestRide.status, 400);

    // Invalid phone -> 400
    const badPhone = await request(app).post("/api/enquiries").send({
      type: "ENQUIRY",
      name: "Rohan Verma",
      phone: "12345",
      message: "Price check",
    });
    assert.equal(badPhone.status, 400);

    // Valid TEST_RIDE creation
    const testRideRes = await request(app).post("/api/enquiries").send({
      type: "TEST_RIDE",
      name: "Rohan Verma",
      phone: "9876543210",
      scooterId: scooter._id.toString(),
      preferredDate: "2027-02-20",
      message: "Morning slot preferred",
    });
    assert.equal(testRideRes.status, 201);
    assert.equal(testRideRes.body.data.enquiry.status, "NEW");
    assert.equal(testRideRes.body.data.enquiry.scooterName, "Ola S1 Pro");
    const enquiryId = testRideRes.body.data.enquiry.id;

    // Valid general ENQUIRY without scooterId
    const genEnqRes = await request(app).post("/api/enquiries").send({
      type: "ENQUIRY",
      name: "Priya Singh",
      phone: "9123456789",
      scooter: "Ola S1 Air",
      message: "EMI options?",
    });
    assert.equal(genEnqRes.status, 201);
    assert.equal(genEnqRes.body.data.enquiry.scooterName, "Ola S1 Air");

    // Guests and customers cannot list/update enquiries
    const guestList = await request(app).get("/api/admin/enquiries");
    assert.equal(guestList.status, 401);

    const custList = await request(app)
      .get("/api/admin/enquiries")
      .set("Authorization", `Bearer ${custToken}`);
    assert.equal(custList.status, 403);

    // Admin list with filter
    const adminList = await request(app)
      .get("/api/admin/enquiries?type=TEST_RIDE&status=NEW")
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(adminList.status, 200);
    assert.equal(adminList.body.data.items.length, 1);
    assert.equal(adminList.body.data.items[0].scooter.slug, "ola-s1-pro");

    // Admin update status
    const patchRes = await request(app)
      .patch(`/api/admin/enquiries/${enquiryId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        status: "SCHEDULED",
        adminNotes: "Confirmed 11 AM test ride",
      });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.data.enquiry.status, "SCHEDULED");
    assert.equal(patchRes.body.data.enquiry.adminNotes, "Confirmed 11 AM test ride");
  });

  it("rate limits POST /api/enquiries", async () => {
    const app = createApp({
      enquiryRateLimitOptions: { windowMs: 60_000, limit: 2 },
    });

    const payload = {
      type: "ENQUIRY",
      name: "Rate Test",
      phone: "9876543210",
      message: "Hello",
    };

    const r1 = await request(app).post("/api/enquiries").send(payload);
    const r2 = await request(app).post("/api/enquiries").send(payload);
    const r3 = await request(app).post("/api/enquiries").send(payload);

    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    assert.equal(r3.status, 429);
    assert.equal(r3.body.error.code, "RATE_LIMITED");
  });
});
