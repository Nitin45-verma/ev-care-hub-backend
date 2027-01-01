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
let Part;
let SiteSettings;
let SlotBooking;
let User;
let getKolkataNow;
let releaseExpiredHolds;
let setRazorpayClientForTest;

function futureDateKolkata(daysAhead = 5) {
  const { date } = getKolkataNow();
  const [year, month, day] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + daysAhead));
  return dt.toISOString().slice(0, 10);
}

async function seedSettings({
  gstPercent = 18,
  slotCapacity = 2,
  serviceDepositAmount = 0,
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
      open: "09:00",
      close: "18:00",
    },
    slotCapacity,
    banners: [],
    gstPercent,
    defaultLaborCharge: 15000,
    serviceDepositAmount,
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

function installMockRazorpay({ shouldFail = false } = {}) {
  let seq = 0;
  setRazorpayClientForTest({
    orders: {
      async create({ amount, currency, receipt }) {
        if (shouldFail) {
          throw new Error("Razorpay down");
        }
        seq += 1;
        return {
          id: `order_rzp_${seq}`,
          amount,
          currency,
          receipt,
        };
      },
    },
  });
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
  ({ Part } = await import("../src/models/Part.js"));
  ({ SiteSettings } = await import("../src/models/SiteSettings.js"));
  ({ SlotBooking } = await import("../src/models/SlotBooking.js"));
  ({ User } = await import("../src/models/User.js"));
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
  ]);
});

after(async () => {
  setRazorpayClientForTest(null);
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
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
  ]);
});

describe("Orders & Checkout API", () => {
  it("allows exactly one checkout to succeed when parallel checkouts race for the last unit", async () => {
    const app = createApp();
    await seedSettings({ gstPercent: 18 });
    const token = await createAndLoginCustomer(app, "race@example.com");

    const part = await Part.create({
      title: "Last Brake Pad",
      slug: "last-brake-pad",
      sku: "EC-BRK-901",
      category: "BRAKE",
      compatibility: ["GEN1_S1_PRO"],
      description: "Only one in stock",
      price: 50000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 1,
      reservedQty: 0,
      lowStockThreshold: 1,
      laborCharge: 0,
      isReplacementAvailable: false,
    });

    const requests = Array.from({ length: 10 }, () =>
      request(app)
        .post("/api/orders/checkout")
        .set("Authorization", `Bearer ${token}`)
        .send({
          items: [
            {
              partId: part._id.toString(),
              qty: 1,
              fulfillmentType: "BUY",
            },
          ],
          deliveryMethod: "PICKUP",
        })
    );

    const responses = await Promise.all(requests);
    const succeeded = responses.filter((r) => r.status === 201);
    const insufficient = responses.filter(
      (r) => r.status === 409 && r.body.error.code === "INSUFFICIENT_STOCK"
    );

    assert.equal(succeeded.length, 1);
    assert.equal(insufficient.length, 9);

    const updatedPart = await Part.findById(part._id).lean();
    assert.equal(updatedPart.reservedQty, 1);

    const orderCount = await Order.countDocuments({});
    assert.equal(orderCount, 1);
  });

  it("ignores client-supplied prices/totals and recalculates everything from DB", async () => {
    const app = createApp();
    await seedSettings({ gstPercent: 18 });
    const token = await createAndLoginCustomer(app, "pricing@example.com");

    const part = await Part.create({
      title: "Ola S1 Rear Tyre",
      slug: "ola-s1-rear-tyre",
      sku: "EC-TYR-902",
      category: "TYRE",
      compatibility: ["GEN1_S1_PRO"],
      description: "Rear tyre",
      price: 200000,
      discountType: "PERCENT",
      discountValue: 10,
      quantity: 10,
      reservedQty: 0,
      lowStockThreshold: 2,
      laborCharge: 20000,
      isReplacementAvailable: true,
    });

    const res = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send({
        items: [
          {
            partId: part._id.toString(),
            qty: 2,
            fulfillmentType: "BUY",
            unitPrice: 1,
            price: 1,
            discountApplied: 999999,
          },
        ],
        deliveryMethod: "SHIP",
        shippingAddress: {
          name: "Ravi Kumar",
          phone: "9876543210",
          line1: "12 MG Road",
          city: "Bengaluru",
          state: "Karnataka",
          postalCode: "560001",
        },
        subtotal: 1,
        grandTotal: 1,
      });

    assert.equal(res.status, 201);
    const { order, razorpay } = res.body.data;
    // 2 * 200000 = 400000; 10% discount = 40000; taxable = 360000; 18% GST = 64800; grandTotal = 424800
    assert.equal(order.subtotal, 400000);
    assert.equal(order.discountTotal, 40000);
    assert.equal(order.laborTotal, 0);
    assert.equal(order.taxTotal, 64800);
    assert.equal(order.grandTotal, 424800);
    assert.equal(order.orderStatus, "PAYMENT_PENDING");
    assert.equal(razorpay.amount, 424800);
  });

  it("shares one appointment for REPLACE_AT_CENTER items, supports deposit-only orders, and rolls back holds on Razorpay failure", async () => {
    const app = createApp();
    await seedSettings({
      gstPercent: 18,
      slotCapacity: 2,
      serviceDepositAmount: 50000,
    });
    const token1 = await createAndLoginCustomer(app, "center1@example.com");
    const token2 = await createAndLoginCustomer(app, "center2@example.com");
    const targetDate = futureDateKolkata(4);

    const partA = await Part.create({
      title: "Brake Pad",
      slug: "brake-pad",
      sku: "EC-BRK-903",
      category: "BRAKE",
      compatibility: ["GEN1_S1_PRO"],
      description: "Brake pad",
      price: 100000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 5,
      reservedQty: 0,
      lowStockThreshold: 2,
      laborCharge: 15000,
      isReplacementAvailable: true,
    });

    const partB = await Part.create({
      title: "Headlamp",
      slug: "headlamp",
      sku: "EC-ELC-904",
      category: "ELECTRICAL",
      compatibility: ["GEN1_S1_PRO"],
      description: "LED headlamp",
      price: 80000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 5,
      reservedQty: 0,
      lowStockThreshold: 2,
      laborCharge: 10000,
      isReplacementAvailable: true,
    });

    // 1) Rollback test when Razorpay fails
    installMockRazorpay({ shouldFail: true });
    const failRes = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token1}`)
      .send({
        items: [
          {
            partId: partA._id.toString(),
            qty: 1,
            fulfillmentType: "REPLACE_AT_CENTER",
          },
          {
            partId: partB._id.toString(),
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
    assert.equal(failRes.status, 502);
    assert.equal((await Part.findById(partA._id)).reservedQty, 0);
    assert.equal((await Part.findById(partB._id)).reservedQty, 0);
    assert.equal(await Appointment.countDocuments({}), 0);
    assert.equal(
      (await SlotBooking.findOne({ date: targetDate, timeSlot: "10:00-11:00" }))
        .bookedCount,
      0
    );

    // 2) Successful REPLACE_AT_CENTER checkout sharing 1 appointment
    installMockRazorpay({ shouldFail: false });
    const okRes = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token1}`)
      .send({
        items: [
          {
            partId: partA._id.toString(),
            qty: 1,
            fulfillmentType: "REPLACE_AT_CENTER",
          },
          {
            partId: partB._id.toString(),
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
    assert.equal(okRes.status, 201);
    assert.ok(okRes.body.data.order.appointmentId);
    assert.equal(await Appointment.countDocuments({}), 1);
    // subtotal = 180000, laborTotal = 25000, taxable = 205000, gst = 36900, grandTotal = 241900
    assert.equal(okRes.body.data.order.grandTotal, 241900);

    // 3) Deposit-only checkout for a service booking
    const depositRes = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${token2}`)
      .send({
        items: [],
        appointment: {
          generation: "GEN2",
          model: "S1_PRO",
          serviceType: "DIAGNOSTIC",
          date: targetDate,
          timeSlot: "11:00-12:00",
        },
      });
    assert.equal(depositRes.status, 201);
    assert.equal(depositRes.body.data.order.orderType, "SERVICE_DEPOSIT");
    assert.equal(depositRes.body.data.order.grandTotal, 50000);
    assert.ok(depositRes.body.data.order.appointmentId);

    // 4) GET /api/orders/my returns only the caller's orders
    const myOrders1 = await request(app)
      .get("/api/orders/my")
      .set("Authorization", `Bearer ${token1}`);
    assert.equal(myOrders1.status, 200);
    assert.equal(myOrders1.body.data.items.length, 1);

    const myOrders2 = await request(app)
      .get("/api/orders/my")
      .set("Authorization", `Bearer ${token2}`);
    assert.equal(myOrders2.status, 200);
    assert.equal(myOrders2.body.data.items.length, 1);
    assert.equal(myOrders2.body.data.items[0].orderType, "SERVICE_DEPOSIT");
  });

  it("releases expired holds safely and exactly once even under concurrent job runs", async () => {
    const app = createApp();
    await seedSettings({ gstPercent: 18, slotCapacity: 2 });
    const token = await createAndLoginCustomer(app, "expire@example.com");
    const targetDate = futureDateKolkata(5);

    const part = await Part.create({
      title: "Controller",
      slug: "controller",
      sku: "EC-CTL-905",
      category: "CONTROLLER",
      compatibility: ["GEN1_S1_PRO"],
      description: "Motor controller",
      price: 300000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 3,
      reservedQty: 0,
      lowStockThreshold: 1,
      laborCharge: 25000,
      isReplacementAvailable: true,
    });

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
          date: targetDate,
          timeSlot: "14:00-15:00",
        },
      });
    assert.equal(checkoutRes.status, 201);
    const orderId = checkoutRes.body.data.order.id;

    // Force holdExpiresAt into the past
    await Order.findByIdAndUpdate(orderId, {
      holdExpiresAt: new Date(Date.now() - 60_000),
    });

    // Run two releaseExpiredHolds calls concurrently
    const [run1, run2] = await Promise.all([
      releaseExpiredHolds(),
      releaseExpiredHolds(),
    ]);

    assert.equal(run1.releasedCount + run2.releasedCount, 1);

    const updatedOrder = await Order.findById(orderId).lean();
    assert.equal(updatedOrder.orderStatus, "CANCELLED");
    assert.equal(updatedOrder.payment.status, "FAILED");

    const updatedPart = await Part.findById(part._id).lean();
    assert.equal(updatedPart.reservedQty, 0);

    const updatedSlot = await SlotBooking.findOne({
      date: targetDate,
      timeSlot: "14:00-15:00",
    }).lean();
    assert.equal(updatedSlot.bookedCount, 0);
  });

  it("enforces auth and ownership on GET /api/orders/:id and GET /api/orders/my, and populates appointment summary", async () => {
    const app = createApp();
    await seedSettings();
    installMockRazorpay();

    const ownerToken = await createAndLoginCustomer(app, "owner-order@example.com");
    const otherToken = await createAndLoginCustomer(app, "other-order@example.com");
    const targetDate = futureDateKolkata(4);

    const part = await Part.create({
      title: "Rear Brake Shoe",
      slug: "rear-brake-shoe",
      sku: "EC-BRK-991",
      category: "BRAKE",
      compatibility: ["UNIVERSAL"],
      description: "Brake shoe",
      price: 50000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 5,
      reservedQty: 0,
      lowStockThreshold: 1,
      laborCharge: 10000,
      isReplacementAvailable: true,
    });

    const checkoutRes = await request(app)
      .post("/api/orders/checkout")
      .set("Authorization", `Bearer ${ownerToken}`)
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
          timeSlot: "10:00-11:00",
        },
      });
    assert.equal(checkoutRes.status, 201);
    const orderId = checkoutRes.body.data.order.id;

    // Guest rejected
    const guestRes = await request(app).get(`/api/orders/${orderId}`);
    assert.equal(guestRes.status, 401);

    // Invalid ID rejected
    const badIdRes = await request(app)
      .get("/api/orders/not-a-valid-id")
      .set("Authorization", `Bearer ${ownerToken}`);
    assert.equal(badIdRes.status, 400);
    assert.equal(badIdRes.body.error.code, "INVALID_ID");

    // Non-existent ID returns 404
    const missingRes = await request(app)
      .get(`/api/orders/${new mongoose.Types.ObjectId().toString()}`)
      .set("Authorization", `Bearer ${ownerToken}`);
    assert.equal(missingRes.status, 404);

    // Another customer cannot view the order
    const otherRes = await request(app)
      .get(`/api/orders/${orderId}`)
      .set("Authorization", `Bearer ${otherToken}`);
    assert.equal(otherRes.status, 403);
    assert.equal(otherRes.body.error.code, "FORBIDDEN");

    // Another customer's /my list does not include owner's order
    const otherListRes = await request(app)
      .get("/api/orders/my")
      .set("Authorization", `Bearer ${otherToken}`);
    assert.equal(otherListRes.status, 200);
    assert.equal(otherListRes.body.data.items.length, 0);

    // Owner gets full order with populated appointment summary
    const ownerRes = await request(app)
      .get(`/api/orders/${orderId}`)
      .set("Authorization", `Bearer ${ownerToken}`);
    assert.equal(ownerRes.status, 200);
    assert.equal(ownerRes.body.data.order.id, orderId);
    assert.equal(ownerRes.body.data.order.appointment.date, targetDate);
    assert.equal(ownerRes.body.data.order.appointment.timeSlot, "10:00-11:00");
    assert.equal(ownerRes.body.data.order.appointment.generation, "GEN2");
    assert.equal(ownerRes.body.data.order.appointment.model, "S1_PRO");

    const ownerListRes = await request(app)
      .get("/api/orders/my")
      .set("Authorization", `Bearer ${ownerToken}`);
    assert.equal(ownerListRes.status, 200);
    assert.equal(ownerListRes.body.data.items.length, 1);
    assert.equal(ownerListRes.body.data.items[0].appointment.date, targetDate);
  });
});
