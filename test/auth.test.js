import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";

const ACCESS_SECRET = "test-access-secret-at-least-32-chars-long";
const REFRESH_SECRET = "test-refresh-secret-at-least-32-chars-long";

let mongoServer;
let createApp;
let User;

function parseCookies(setCookieHeaders = []) {
  const cookies = {};
  for (const header of setCookieHeaders) {
    const parts = header.split(";").map((part) => part.trim());
    const [nameValue, ...attrs] = parts;
    const eqIndex = nameValue.indexOf("=");
    if (eqIndex === -1) continue;
    const name = nameValue.slice(0, eqIndex);
    const value = decodeURIComponent(nameValue.slice(eqIndex + 1));
    cookies[name] = {
      value,
      raw: header,
      attrs: attrs.map((a) => a.toLowerCase()),
    };
  }
  return cookies;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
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
  ({ User } = await import("../src/models/User.js"));
  await User.init();
});

after(async () => {
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  await User.deleteMany({});
});

describe("Auth & RBAC API", () => {
  it("registers a customer, ignores role, sets cookies, and stores SHA-256 refresh hash", async () => {
    const app = createApp();

    const res = await request(app).post("/api/auth/register").send({
      name: "Ravi Kumar",
      email: "Ravi@Example.com",
      phone: "9876543210",
      password: "Password123!",
      role: "admin",
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.user.email, "ravi@example.com");
    assert.equal(res.body.data.user.role, "customer");
    assert.equal(res.body.data.user.passwordHash, undefined);
    assert.equal(res.body.data.user.refreshTokenHash, undefined);
    assert.ok(res.body.data.accessToken);

    const accessPayload = jwt.verify(res.body.data.accessToken, ACCESS_SECRET);
    assert.equal(accessPayload.exp - accessPayload.iat, 15 * 60);
    assert.equal(accessPayload.role, "customer");

    const cookies = parseCookies(res.headers["set-cookie"]);
    assert.ok(cookies.refreshToken?.value);
    assert.ok(cookies.refreshToken.attrs.includes("httponly"));
    assert.ok(cookies.refreshToken.attrs.includes("path=/api/auth"));
    assert.ok(cookies.refreshToken.attrs.includes("samesite=lax"));

    assert.ok(cookies.csrfToken?.value);
    assert.ok(!cookies.csrfToken.attrs.includes("httponly"));
    assert.ok(cookies.csrfToken.attrs.includes("samesite=lax"));

    const refreshPayload = jwt.verify(cookies.refreshToken.value, REFRESH_SECRET);
    assert.equal(refreshPayload.exp - refreshPayload.iat, 7 * 24 * 60 * 60);

    const dbUser = await User.findOne({ email: "ravi@example.com" }).select(
      "+refreshTokenHash"
    );
    assert.equal(dbUser.role, "customer");
    assert.equal(dbUser.refreshTokenHash, sha256(cookies.refreshToken.value));
    assert.notEqual(dbUser.refreshTokenHash, cookies.refreshToken.value);
  });

  it("rejects duplicate email and invalid registration payloads", async () => {
    const app = createApp();

    const invalidRes = await request(app).post("/api/auth/register").send({
      name: "A",
      email: "not-an-email",
      phone: "12345",
      password: "short",
    });
    assert.equal(invalidRes.status, 400);
    assert.equal(invalidRes.body.error.code, "VALIDATION_ERROR");

    await request(app).post("/api/auth/register").send({
      name: "Ravi Kumar",
      email: "ravi@example.com",
      phone: "9876543210",
      password: "Password123!",
    });

    const dupRes = await request(app).post("/api/auth/register").send({
      name: "Ravi Again",
      email: "ravi@example.com",
      phone: "9876543211",
      password: "Password123!",
    });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.error.code, "EMAIL_EXISTS");
  });

  it("logs in, serves /api/auth/me, and enforces customer 403 / admin 200 on /api/admin/ping", async () => {
    const app = createApp();

    const regRes = await request(app).post("/api/auth/register").send({
      name: "Customer One",
      email: "customer@example.com",
      phone: "9876543210",
      password: "Password123!",
    });
    const customerToken = regRes.body.data.accessToken;

    const meRes = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${customerToken}`);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.data.user.email, "customer@example.com");

    const unauthMe = await request(app).get("/api/auth/me");
    assert.equal(unauthMe.status, 401);

    const customerAdminRes = await request(app)
      .get("/api/admin/ping")
      .set("Authorization", `Bearer ${customerToken}`);
    assert.equal(customerAdminRes.status, 403);
    assert.equal(customerAdminRes.body.error.code, "FORBIDDEN");

    const unauthAdminRes = await request(app).get("/api/admin/ping");
    assert.equal(unauthAdminRes.status, 401);

    await User.create({
      name: "Center Admin",
      email: "admin@example.com",
      phone: "9876543212",
      passwordHash: await bcrypt.hash("AdminPass123!", 12),
      role: "admin",
      vehicles: [],
    });

    const badLogin = await request(app).post("/api/auth/login").send({
      email: "admin@example.com",
      password: "WrongPassword!",
    });
    assert.equal(badLogin.status, 401);

    const adminLogin = await request(app).post("/api/auth/login").send({
      email: "admin@example.com",
      password: "AdminPass123!",
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.body.data.accessToken;

    const adminPingRes = await request(app)
      .get("/api/admin/ping")
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(adminPingRes.status, 200);
    assert.equal(adminPingRes.body.data.ok, true);
    assert.equal(adminPingRes.body.data.role, "admin");
  });

  it("rotates refresh token, enforces CSRF, and revokes session on refresh token reuse", async () => {
    const app = createApp();

    const regRes = await request(app).post("/api/auth/register").send({
      name: "Rotate User",
      email: "rotate@example.com",
      phone: "9876543210",
      password: "Password123!",
    });

    const initialCookies = parseCookies(regRes.headers["set-cookie"]);
    const oldRefresh = initialCookies.refreshToken.value;
    const oldCsrf = initialCookies.csrfToken.value;

    const noCsrfRes = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", [`refreshToken=${oldRefresh}`, `csrfToken=${oldCsrf}`]);
    assert.equal(noCsrfRes.status, 403);
    assert.equal(noCsrfRes.body.error.code, "CSRF_INVALID");

    const refreshRes = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", [`refreshToken=${oldRefresh}`, `csrfToken=${oldCsrf}`])
      .set("X-CSRF-Token", oldCsrf);
    assert.equal(refreshRes.status, 200);
    assert.ok(refreshRes.body.data.accessToken);

    const rotatedCookies = parseCookies(refreshRes.headers["set-cookie"]);
    const newRefresh = rotatedCookies.refreshToken.value;
    const newCsrf = rotatedCookies.csrfToken.value;
    assert.notEqual(newRefresh, oldRefresh);

    // Reusing the old refresh token must fail AND revoke the entire session.
    const reuseRes = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", [`refreshToken=${oldRefresh}`, `csrfToken=${newCsrf}`])
      .set("X-CSRF-Token", newCsrf);
    assert.equal(reuseRes.status, 401);
    assert.equal(reuseRes.body.error.code, "REFRESH_TOKEN_REUSED");

    const dbUser = await User.findOne({ email: "rotate@example.com" }).select(
      "+refreshTokenHash"
    );
    assert.equal(dbUser.refreshTokenHash, null);

    // Even the newer refresh token is now rejected because the session was revoked.
    const afterRevokeRes = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", [`refreshToken=${newRefresh}`, `csrfToken=${newCsrf}`])
      .set("X-CSRF-Token", newCsrf);
    assert.equal(afterRevokeRes.status, 401);
  });

  it("requires CSRF on logout, clears cookies, and invalidates refresh token", async () => {
    const app = createApp();

    const regRes = await request(app).post("/api/auth/register").send({
      name: "Logout User",
      email: "logout@example.com",
      phone: "9876543210",
      password: "Password123!",
    });
    const cookies = parseCookies(regRes.headers["set-cookie"]);
    const refreshToken = cookies.refreshToken.value;
    const csrfToken = cookies.csrfToken.value;

    const noCsrfLogout = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", [`refreshToken=${refreshToken}`, `csrfToken=${csrfToken}`]);
    assert.equal(noCsrfLogout.status, 403);

    const logoutRes = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", [`refreshToken=${refreshToken}`, `csrfToken=${csrfToken}`])
      .set("X-CSRF-Token", csrfToken);
    assert.equal(logoutRes.status, 200);

    const dbUser = await User.findOne({ email: "logout@example.com" }).select(
      "+refreshTokenHash"
    );
    assert.equal(dbUser.refreshTokenHash, null);

    const refreshAfterLogout = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", [`refreshToken=${refreshToken}`, `csrfToken=${csrfToken}`])
      .set("X-CSRF-Token", csrfToken);
    assert.equal(refreshAfterLogout.status, 401);
  });

  it("rate limits auth endpoints", async () => {
    const app = createApp({
      authRateLimitOptions: { windowMs: 60_000, limit: 3 },
    });

    for (let i = 0; i < 3; i += 1) {
      const res = await request(app).post("/api/auth/login").send({
        email: "nobody@example.com",
        password: "Password123!",
      });
      assert.equal(res.status, 401);
    }

    const limitedRes = await request(app).post("/api/auth/login").send({
      email: "nobody@example.com",
      password: "Password123!",
    });
    assert.equal(limitedRes.status, 429);
    assert.equal(limitedRes.body.error.code, "RATE_LIMITED");
  });
});
