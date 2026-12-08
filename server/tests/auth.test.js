import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { hashRefreshToken } from "../src/utils/tokens.js";

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET = "test-access-secret-with-at-least-32-bytes";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret-with-at-least-32-bytes";
process.env.CLIENT_URL = "http://localhost:5173";

let replSet;
let app;
let createApplication;
let User;
let Organization;
let Membership;
let Location;
let RefreshToken;
let RateLimitBucket;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  process.env.MONGODB_URI = replSet.getUri();

  ({ createApp: createApplication } = await import("../src/app.js"));
  ({ default: User } = await import("../src/models/User.js"));
  ({ default: Organization } = await import("../src/models/Organization.js"));
  ({ default: Membership } = await import("../src/models/Membership.js"));
  ({ default: Location } = await import("../src/models/Location.js"));
  ({ default: RefreshToken } = await import("../src/models/RefreshToken.js"));
  ({ default: RateLimitBucket } = await import("../src/models/RateLimitBucket.js"));

  await mongoose.connect(process.env.MONGODB_URI);
  await Promise.all([
    User.init(),
    Organization.init(),
    Membership.init(),
    Location.init(),
    RefreshToken.init(),
    RateLimitBucket.init(),
  ]);
  app = createApplication();
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Organization.deleteMany({}),
    Membership.deleteMany({}),
    Location.deleteMany({}),
    RefreshToken.deleteMany({}),
    RateLimitBucket.deleteMany({}),
  ]);
});

after(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

const registration = {
  shopName: "Corner Shop",
  name: "Asha Retailer",
  email: "ASHA@example.com",
  password: "correct-horse-battery",
};

function refreshCookie(response) {
  const cookie = response.headers["set-cookie"]?.find((value) =>
    value.startsWith("smartstock_refresh=")
  );
  assert.ok(cookie, "expected refresh cookie");
  return cookie.split(";")[0];
}

async function createSecondOrganization(userId, role = "manager") {
  const org = await Organization.create({
    shopName: "Second Shop",
    ownerUserId: userId,
  });
  await Membership.create({ userId, orgId: org._id, role, status: "active" });
  return org;
}

test("registration creates tenant records in one transaction and login returns a cookie", async () => {
  const registerResponse = await request(app)
    .post("/api/auth/register")
    .send(registration)
    .expect(201);

  assert.equal(registerResponse.body.user.email, "asha@example.com");
  assert.equal(typeof registerResponse.body.accessToken, "string");
  assert.match(refreshCookie(registerResponse), /smartstock_refresh=/);
  assert.match(registerResponse.headers["set-cookie"][0], /HttpOnly/i);

  const user = await User.findOne({ email: "asha@example.com" });
  assert.ok(user);
  assert.equal(user.passwordHash, undefined);
  assert.equal((await User.findById(user._id).select("+passwordHash")).passwordHash.startsWith("$2"), true);
  const organization = await Organization.findById(user.lastActiveOrgId);
  assert.equal(organization.plan, "free");
  assert.equal(await Membership.countDocuments({ orgId: organization._id, role: "owner" }), 1);
  assert.equal(await Location.countDocuments({ orgId: organization._id, name: "Main location" }), 1);

  const loginResponse = await request(app)
    .post("/api/auth/login")
    .send({ email: "asha@example.com", password: registration.password })
    .expect(200);
  assert.equal(loginResponse.body.user.id, user._id.toString());
  assert.ok(refreshCookie(loginResponse));
});

test("duplicate email is rejected regardless of case", async () => {
  await request(app).post("/api/auth/register").send(registration).expect(201);
  const response = await request(app)
    .post("/api/auth/register")
    .send({ ...registration, email: "asha@EXAMPLE.com" })
    .expect(409);
  assert.equal(response.body.error.code, "EMAIL_IN_USE");
  assert.equal(await User.countDocuments({}), 1);
});

test("invalid credentials use the same generic message", async () => {
  await request(app).post("/api/auth/register").send(registration).expect(201);
  const wrongPassword = await request(app)
    .post("/api/auth/login")
    .send({ email: registration.email, password: "wrong-password" })
    .expect(401);
  const unknownEmail = await request(app)
    .post("/api/auth/login")
    .send({ email: "nobody@example.com", password: "wrong-password" })
    .expect(401);
  assert.equal(wrongPassword.body.error.message, unknownEmail.body.error.message);
});

test("invalid, expired, and missing access tokens are rejected", async () => {
  await request(app).get("/api/auth/me").expect(401);
  await request(app)
    .get("/api/auth/me")
    .set("Authorization", "Bearer definitely-not-a-token")
    .expect(401);

  const registered = await request(app).post("/api/auth/register").send(registration);
  const expired = jwt.sign(
    { orgId: registered.body.organization.id },
    process.env.JWT_ACCESS_SECRET,
    {
      subject: registered.body.user.id,
      expiresIn: -1,
      issuer: "smartstock-api",
      audience: "smartstock-client",
      algorithm: "HS256",
    }
  );
  await request(app)
    .get("/api/auth/me")
    .set("Authorization", `Bearer ${expired}`)
    .expect(401);
});

test("refresh rotation invalidates old token and reuse revokes the family", async () => {
  const agent = request.agent(app);
  const registrationResponse = await agent.post("/api/auth/register").send(registration);
  const oldCookie = refreshCookie(registrationResponse);
  const rotated = await agent
    .post("/api/auth/refresh")
    .set("Origin", process.env.CLIENT_URL)
    .expect(200);
  assert.notEqual(refreshCookie(rotated), oldCookie);

  await request(app)
    .post("/api/auth/refresh")
    .set("Origin", process.env.CLIENT_URL)
    .set("Cookie", oldCookie)
    .expect(401);
  const records = await RefreshToken.find({}).select("+tokenHash");
  assert.equal(records.length, 2);
  assert.ok(records.every((record) => record.revokedAt));
  assert.ok(records.every((record) => record.reuseDetectedAt));
});

test("expired refresh token is rejected", async () => {
  const agent = request.agent(app);
  const registered = await agent.post("/api/auth/register").send(registration);
  const cookie = refreshCookie(registered);
  await RefreshToken.updateOne({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  await agent
    .post("/api/auth/refresh")
    .set("Origin", process.env.CLIENT_URL)
    .set("Cookie", cookie)
    .expect(401);
});

test("refresh and logout reject missing or untrusted browser origins", async () => {
  const agent = request.agent(app);
  const registered = await agent.post("/api/auth/register").send(registration);
  const cookie = refreshCookie(registered);

  await request(app)
    .post("/api/auth/refresh")
    .set("Cookie", cookie)
    .expect(403);
  await request(app)
    .post("/api/auth/refresh")
    .set("Origin", "https://untrusted.example")
    .set("Cookie", cookie)
    .expect(403);
  await request(app)
    .post("/api/auth/logout")
    .set("Origin", "https://untrusted.example")
    .set("Cookie", cookie)
    .expect(403);
  assert.equal((await RefreshToken.findOne({})).revokedAt, null);

  await agent
    .post("/api/auth/logout")
    .set("Origin", process.env.CLIENT_URL)
    .expect(204);
  assert.ok((await RefreshToken.findOne({})).revokedAt);
});

test("logout revokes the presented refresh-token family but preserves other sessions", async () => {
  const registered = await request(app).post("/api/auth/register").send(registration);
  const registeredToken = await RefreshToken.findOne({}).select("+tokenHash");
  await request(app)
    .post("/api/auth/login")
    .send({ email: registration.email, password: registration.password })
    .expect(200);
  const loggedInToken = await RefreshToken.findOne({
    _id: { $ne: registeredToken._id },
  }).select("+tokenHash");
  assert.notEqual(registeredToken.familyId, loggedInToken.familyId);

  await RefreshToken.create({
    userId: registeredToken.userId,
    orgId: registeredToken.orgId,
    tokenHash: hashRefreshToken("test-family-sibling"),
    familyId: registeredToken.familyId,
    expiresAt: new Date(Date.now() + 60_000),
  });

  await request(app)
    .post("/api/auth/logout")
    .set("Origin", process.env.CLIENT_URL)
    .set("Cookie", refreshCookie(registered))
    .expect(204);

  const records = await RefreshToken.find({}).select("+tokenHash");
  const registeredFamilyRecords = records.filter(
    (record) => record.familyId === registeredToken.familyId
  );
  const otherSession = records.find(
    (record) => record.familyId === loggedInToken.familyId
  );
  assert.equal(registeredFamilyRecords.length, 2);
  assert.ok(registeredFamilyRecords.every((record) => record.revokedAt));
  assert.equal(otherSession.revokedAt, null);
});

test("Mongo rate-limit stores share atomic counters across instances", async () => {
  const { MongoRateLimitStore } = await import("../src/utils/MongoRateLimitStore.js");
  const firstStore = new MongoRateLimitStore("shared-test");
  const secondStore = new MongoRateLimitStore("shared-test");
  const isolatedStore = new MongoRateLimitStore("isolated-test");
  for (const store of [firstStore, secondStore, isolatedStore]) {
    store.init({ windowMs: 60_000 });
  }

  const counts = await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      (index % 2 === 0 ? firstStore : secondStore).increment("test-client")
    )
  );
  assert.deepEqual(
    counts.map((count) => count.totalHits).sort((left, right) => left - right),
    Array.from({ length: 20 }, (_, index) => index + 1)
  );
  assert.equal((await firstStore.get("test-client")).totalHits, 20);
  assert.equal((await isolatedStore.increment("test-client")).totalHits, 1);
  assert.equal(await RateLimitBucket.countDocuments({ namespace: "shared-test" }), 1);

  await secondStore.resetKey("test-client");
  assert.equal(await firstStore.get("test-client"), undefined);
  await isolatedStore.resetAll();
});

test("organization switching requires a valid unexpired refresh token", async () => {
  const agent = request.agent(app);
  const registered = await agent.post("/api/auth/register").send(registration);
  const user = await User.findById(registered.body.user.id);
  const secondOrg = await createSecondOrganization(user._id);
  const authHeader = `Bearer ${registered.body.accessToken}`;

  await request(app)
    .post("/api/auth/switch-org")
    .set("Authorization", authHeader)
    .send({ orgId: secondOrg._id.toString() })
    .expect(401);
  assert.equal(await RefreshToken.countDocuments({}), 1);
  assert.equal((await User.findById(user._id)).lastActiveOrgId.toString(), registered.body.organization.id);

  const currentToken = await RefreshToken.findOne({ userId: user._id });
  await RefreshToken.updateOne(
    { _id: currentToken._id },
    { $set: { expiresAt: new Date(Date.now() - 1000) } }
  );
  await agent
    .post("/api/auth/switch-org")
    .set("Authorization", authHeader)
    .send({ orgId: secondOrg._id.toString() })
    .expect(401);
  assert.equal(await RefreshToken.countDocuments({}), 1);
  assert.equal((await RefreshToken.findById(currentToken._id)).revokedAt, null);
});

test("organization selection and switching enforce active memberships", async () => {
  const registered = await request(app).post("/api/auth/register").send(registration);
  const user = await User.findById(registered.body.user.id);
  const secondOrg = await createSecondOrganization(user._id);
  user.lastActiveOrgId = null;
  await user.save();

  const missingSelection = await request(app)
    .post("/api/auth/login")
    .send({ email: registration.email, password: registration.password })
    .expect(409);
  assert.equal(missingSelection.body.error.code, "ORGANIZATION_SELECTION_REQUIRED");

  const agent = request.agent(app);
  const signedIn = await agent
    .post("/api/auth/login")
    .send({ email: registration.email, password: registration.password, orgId: secondOrg._id.toString() })
    .expect(200);
  const switched = await agent
    .post("/api/auth/switch-org")
    .set("Authorization", `Bearer ${signedIn.body.accessToken}`)
    .send({ orgId: registered.body.organization.id })
    .expect(200);
  assert.equal(switched.body.organization.id, registered.body.organization.id);
  const me = await agent
    .get("/api/auth/me")
    .set("Authorization", `Bearer ${switched.body.accessToken}`)
    .expect(200);
  assert.equal(me.body.activeOrganizationId, registered.body.organization.id);
});

test("organization route enforces role restrictions and hides cross-tenant records", async () => {
  const owner = await request(app).post("/api/auth/register").send(registration);
  const ownerId = owner.body.user.id;
  const otherOrg = await createSecondOrganization(ownerId, "manager");

  await request(app)
    .get(`/api/organizations/${otherOrg._id}`)
    .set("Authorization", `Bearer ${owner.body.accessToken}`)
    .expect(404);
  await request(app)
    .get(`/api/organizations/${owner.body.organization.id}`)
    .set("Authorization", `Bearer ${owner.body.accessToken}`)
    .expect(200);

  const staffRegistration = await request(app)
    .post("/api/auth/register")
    .send({ ...registration, name: "Staff Member", email: "staff@example.com" })
    .expect(201);
  const staffUser = await User.findById(staffRegistration.body.user.id);
  await Membership.create({
    userId: staffUser._id,
    orgId: owner.body.organization.id,
    role: "staff",
    status: "active",
  });
  staffUser.lastActiveOrgId = owner.body.organization.id;
  await staffUser.save();
  const staffLogin = await request(app)
    .post("/api/auth/login")
    .send({ email: "staff@example.com", password: registration.password })
    .expect(200);
  await request(app)
    .get(`/api/organizations/${owner.body.organization.id}`)
    .set("Authorization", `Bearer ${staffLogin.body.accessToken}`)
    .expect(403);
});

test("inactive membership blocks a previously issued access token", async () => {
  const registered = await request(app).post("/api/auth/register").send(registration);
  await Membership.updateOne(
    { userId: registered.body.user.id, orgId: registered.body.organization.id },
    { $set: { status: "suspended" } }
  );
  await request(app)
    .get("/api/auth/me")
    .set("Authorization", `Bearer ${registered.body.accessToken}`)
    .expect(403);
});

test("registration rolls back all records when a later insert fails", async () => {
  const originalCreate = Location.create;
  const originalConsoleError = console.error;
  Location.create = async function failLocationInsert() {
    throw new Error("forced transaction failure");
  };
  console.error = () => {};
  try {
    await request(app).post("/api/auth/register").send(registration).expect(500);
  } finally {
    Location.create = originalCreate;
    console.error = originalConsoleError;
  }

  assert.equal(await User.countDocuments({}), 0);
  assert.equal(await Organization.countDocuments({}), 0);
  assert.equal(await Membership.countDocuments({}), 0);
  assert.equal(await RefreshToken.countDocuments({}), 0);
});
