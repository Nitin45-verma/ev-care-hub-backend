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
let Part;
let User;
let setImageKitClientForTest;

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
  ({ Part } = await import("../src/models/Part.js"));
  ({ User } = await import("../src/models/User.js"));
  ({ setImageKitClientForTest } = await import("../src/config/imagekit.js"));

  await Promise.all([Part.init(), User.init()]);
});

after(async () => {
  setImageKitClientForTest(null);
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  setImageKitClientForTest(null);
  await Promise.all([Part.deleteMany({}), User.deleteMany({})]);
});

describe("Parts & Image Upload API", () => {
  it("lists public parts with combined filters, pagination, sorting, and computed fields", async () => {
    const app = createApp();

    await Part.create([
      {
        title: "Ola S1 Front Brake Pad",
        slug: "ola-s1-front-brake-pad",
        sku: "EC-BRK-101",
        category: "BRAKE",
        compatibility: ["GEN1_S1", "GEN1_S1_PRO"],
        description: "Front brake pad for Ola S1",
        price: 100000,
        discountType: "PERCENT",
        discountValue: 10,
        quantity: 6,
        reservedQty: 2,
        lowStockThreshold: 5,
        laborCharge: 15000,
        isActive: true,
      },
      {
        title: "Ola S1 Rear Brake Shoe",
        slug: "ola-s1-rear-brake-shoe",
        sku: "EC-BRK-102",
        category: "BRAKE",
        compatibility: ["GEN1_S1_PRO", "GEN2_S1_PRO"],
        description: "Rear brake shoe for Ola S1",
        price: 50000,
        discountType: "FLAT",
        discountValue: 5000,
        quantity: 20,
        reservedQty: 0,
        lowStockThreshold: 5,
        laborCharge: 10000,
        isActive: true,
      },
      {
        title: "Scooter Brake Drum",
        slug: "scooter-brake-drum",
        sku: "EC-BRK-103",
        category: "BRAKE",
        compatibility: ["UNIVERSAL"],
        description: "Brake drum for EV Scooter",
        price: 80000,
        discountType: "NONE",
        discountValue: 0,
        quantity: 10,
        reservedQty: 0,
        lowStockThreshold: 3,
        laborCharge: 12000,
        isActive: true,
      },
      {
        title: "Ola S1 Inactive Brake",
        slug: "ola-s1-inactive-brake",
        sku: "EC-BRK-104",
        category: "BRAKE",
        compatibility: ["GEN2_S1_X"],
        description: "Discontinued brake part",
        price: 30000,
        discountType: "NONE",
        discountValue: 0,
        quantity: 10,
        reservedQty: 0,
        lowStockThreshold: 3,
        laborCharge: 0,
        isActive: false,
      },
    ]);

    const res = await request(app).get(
      "/api/parts?search=brake&category=BRAKE&generation=GEN1&model=S1_PRO&sort=price_asc&page=1&limit=2"
    );

    assert.equal(res.status, 200);
    // Matches GEN1_S1_PRO parts (2) + UNIVERSAL part (1) = 3 total
    assert.equal(res.body.data.pagination.total, 3);
    assert.equal(res.body.data.pagination.totalPages, 2);
    assert.equal(res.body.data.items.length, 2);

    const first = res.body.data.items[0];
    assert.equal(first.sku, "EC-BRK-102");
    assert.equal(first.finalPrice, 45000);
    assert.equal(first.availableStock, 20);
    assert.equal(first.isLowStock, false);

    const page2 = await request(app).get(
      "/api/parts?search=brake&category=BRAKE&generation=GEN1&model=S1_PRO&sort=price_asc&page=2&limit=2"
    );
    assert.equal(page2.status, 200);
    const last = page2.body.data.items[0];
    assert.equal(last.sku, "EC-BRK-101");
    assert.equal(last.finalPrice, 90000);
    assert.equal(last.availableStock, 4);
    assert.equal(last.isLowStock, true);

    // Gen 2 S1 Pro must only match EC-BRK-102 + UNIVERSAL (not EC-BRK-101 which is Gen 1 only)
    const gen2Res = await request(app).get(
      "/api/parts?search=brake&category=BRAKE&generation=GEN2&model=S1_PRO"
    );
    assert.equal(gen2Res.status, 200);
    assert.deepEqual(
      gen2Res.body.data.items.map((p) => p.sku).sort(),
      ["EC-BRK-102", "EC-BRK-103"]
    );

    // Invalid generation + model pair is rejected
    const invalidFilterRes = await request(app).get(
      "/api/parts?generation=GEN1&model=S1_X"
    );
    assert.equal(invalidFilterRes.status, 400);

    const slugRes = await request(app).get("/api/parts/ola-s1-front-brake-pad");
    assert.equal(slugRes.status, 200);
    assert.equal(slugRes.body.data.part.finalPrice, 90000);
    assert.equal(slugRes.body.data.part.availableStock, 4);
    assert.equal(slugRes.body.data.part.isLowStock, true);

    const inactiveSlugRes = await request(app).get(
      "/api/parts/ola-s1-inactive-brake"
    );
    assert.equal(inactiveSlugRes.status, 404);
  });

  it("allows admin to create, list, update, and soft-delete parts while blocking customers", async () => {
    const app = createApp();
    const customerToken = await createAndLoginUser(app, {
      email: "customer@example.com",
      role: "customer",
    });
    const adminToken = await createAndLoginUser(app, {
      email: "admin@example.com",
      role: "admin",
    });

    const forbiddenRes = await request(app)
      .post("/api/admin/parts")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({
        title: "Test Part",
        sku: "EC-TST-001",
        category: "TYRE",
        compatibility: ["GEN1_S1_PRO"],
        description: "Test tyre",
        price: 100000,
      });
    assert.equal(forbiddenRes.status, 403);

    // Rejects UNIVERSAL combined with other compatibility values
    const badCompatRes = await request(app)
      .post("/api/admin/parts")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        title: "Invalid Universal Combo",
        sku: "EC-TYR-BAD",
        category: "TYRE",
        compatibility: ["UNIVERSAL", "GEN1_S1"],
        description: "Should fail validation",
        price: 100000,
      });
    assert.equal(badCompatRes.status, 400);

    // Legacy OLA_S1 part with empty compatibility stays readable and flagged
    await Part.collection.insertOne({
      title: "Legacy Brake Pad",
      slug: "legacy-brake-pad",
      sku: "EC-LEG-001",
      category: "BRAKE",
      vehicleType: "OLA_S1",
      description: "Old part before compatibility migration",
      price: 50000,
      discountType: "NONE",
      discountValue: 0,
      quantity: 5,
      reservedQty: 0,
      lowStockThreshold: 2,
      laborCharge: 0,
      isReplacementAvailable: true,
      images: [],
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const needsCompatRes = await request(app)
      .get("/api/admin/parts?needsCompatibility=true")
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(needsCompatRes.status, 200);
    assert.equal(needsCompatRes.body.data.items.length, 1);
    assert.equal(needsCompatRes.body.data.items[0].sku, "EC-LEG-001");
    assert.equal(needsCompatRes.body.data.items[0].needsCompatibility, true);

    const createRes = await request(app)
      .post("/api/admin/parts")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        title: "Ola S1 Rear Tyre Pro",
        sku: "EC-TYR-201",
        category: "TYRE",
        compatibility: ["GEN1_S1_PRO", "GEN2_S1_PRO"],
        description: "Heavy duty rear tyre",
        price: 250000,
        discountType: "FLAT",
        discountValue: 25000,
        quantity: 3,
        lowStockThreshold: 5,
        laborCharge: 20000,
      });

    assert.equal(createRes.status, 201);
    const created = createRes.body.data.part;
    assert.equal(created.slug, "ola-s1-rear-tyre-pro");
    assert.equal(created.finalPrice, 225000);
    assert.equal(created.availableStock, 3);
    assert.equal(created.isLowStock, true);

    const updateRes = await request(app)
      .patch(`/api/admin/parts/${created.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        quantity: 12,
        discountType: "PERCENT",
        discountValue: 20,
      });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.data.part.finalPrice, 200000);
    assert.equal(updateRes.body.data.part.availableStock, 12);
    assert.equal(updateRes.body.data.part.isLowStock, false);

    const deleteRes = await request(app)
      .delete(`/api/admin/parts/${created.id}`)
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(deleteRes.status, 200);
    assert.equal(deleteRes.body.data.part.isActive, false);

    const publicAfterDelete = await request(app).get(
      "/api/parts/ola-s1-rear-tyre-pro"
    );
    assert.equal(publicAfterDelete.status, 404);

    const adminListInactive = await request(app)
      .get("/api/admin/parts?isActive=false")
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(adminListInactive.status, 200);
    assert.equal(adminListInactive.body.data.items.length, 1);
  });

  it("uploads images to ImageKit, validates type/size, and deletes by fileId", async () => {
    const app = createApp();
    const adminToken = await createAndLoginUser(app, {
      email: "admin@example.com",
      role: "admin",
    });

    const deletedIds = [];
    setImageKitClientForTest({
      async upload({ fileName }) {
        return {
          url: `https://ik.imagekit.io/demo/${fileName}`,
          fileId: "ik_file_123",
          name: fileName,
        };
      },
      async deleteFile(fileId) {
        deletedIds.push(fileId);
      },
    });

    const badTypeRes = await request(app)
      .post("/api/admin/upload-image")
      .set("Authorization", `Bearer ${adminToken}`)
      .attach("image", Buffer.from("hello world"), {
        filename: "notes.txt",
        contentType: "text/plain",
      });
    assert.equal(badTypeRes.status, 400);
    assert.equal(badTypeRes.body.error.code, "INVALID_FILE_TYPE");

    const oversizedBuffer = Buffer.alloc(5 * 1024 * 1024 + 1, 0);
    const tooLargeRes = await request(app)
      .post("/api/admin/upload-image")
      .set("Authorization", `Bearer ${adminToken}`)
      .attach("image", oversizedBuffer, {
        filename: "huge.png",
        contentType: "image/png",
      });
    assert.equal(tooLargeRes.status, 400);
    assert.equal(tooLargeRes.body.error.code, "FILE_TOO_LARGE");

    const uploadRes = await request(app)
      .post("/api/admin/upload-image")
      .set("Authorization", `Bearer ${adminToken}`)
      .attach("image", Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
        filename: "part.png",
        contentType: "image/png",
      });
    assert.equal(uploadRes.status, 201);
    assert.equal(uploadRes.body.data.fileId, "ik_file_123");
    assert.equal(uploadRes.body.data.url, "https://ik.imagekit.io/demo/part.png");

    const delRes = await request(app)
      .delete("/api/admin/images/ik_file_123")
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(delRes.status, 200);
    assert.deepEqual(deletedIds, ["ik_file_123"]);
  });
});
