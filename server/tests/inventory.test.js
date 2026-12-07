import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET = "inventory-test-access-secret-at-least-32-bytes";
process.env.JWT_REFRESH_SECRET = "inventory-test-refresh-secret-at-least-32-bytes";
process.env.CLIENT_URL = "http://localhost:5173";

let replSet;
let app;
let createApplication;
let User;
let Organization;
let Membership;
let Location;
let RefreshToken;
let Category;
let Product;
let ProductVariant;
let StockLevel;
let StockLog;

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
  ({ default: Category } = await import("../src/models/Category.js"));
  ({ default: Product } = await import("../src/models/Product.js"));
  ({ default: ProductVariant } = await import("../src/models/ProductVariant.js"));
  ({ default: StockLevel } = await import("../src/models/StockLevel.js"));
  ({ default: StockLog } = await import("../src/models/StockLog.js"));

  await mongoose.connect(process.env.MONGODB_URI);
  await Promise.all([
    User.init(),
    Organization.init(),
    Membership.init(),
    Location.init(),
    RefreshToken.init(),
    Category.init(),
    Product.init(),
    ProductVariant.init(),
    StockLevel.init(),
    StockLog.init(),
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
    Category.deleteMany({}),
    Product.deleteMany({}),
    ProductVariant.deleteMany({}),
    StockLevel.deleteMany({}),
    StockLog.deleteMany({}),
  ]);
});

after(async () => {
  try {
    await mongoose.disconnect();
  } finally {
    if (replSet) await replSet.stop();
  }
});

let sequence = 0;

async function registerOwner() {
  sequence += 1;
  const email = `owner${sequence}@inventory-test.example`;
  const response = await request(app)
    .post("/api/auth/register")
    .send({
      shopName: `Test Shop ${sequence}`,
      name: "Inventory Owner",
      email,
      password: "correct-horse-battery",
    })
    .expect(201);
  return {
    token: response.body.accessToken,
    userId: response.body.user.id,
    orgId: response.body.organization.id,
    email,
  };
}

function authorized(token) {
  return { Authorization: `Bearer ${token}` };
}

function productInput(overrides = {}) {
  return {
    name: "Everyday Widget",
    sku: `WIDGET-${sequence}-A`,
    unit: "pcs",
    price: 1299,
    costPrice: 500,
    reorderLevel: 5,
    hasVariants: false,
    ...overrides,
  };
}

function postProduct(token, overrides = {}) {
  return request(app)
    .post("/api/products")
    .set(authorized(token))
    .send(productInput(overrides));
}

function postMovement(token, operation, input) {
  const { idempotencyKey = randomUUID(), ...payload } = input;
  return request(app)
    .post(`/api/stock/${operation}`)
    .set(authorized(token))
    .send({ ...payload, idempotencyKey });
}

async function createStaffMember(owner) {
  sequence += 1;
  const registration = await request(app)
    .post("/api/auth/register")
    .send({
      shopName: "Staff Test Shop",
      name: "Staff User",
      email: `staff${sequence}@inventory-test.example`,
      password: "correct-horse-battery",
    })
    .expect(201);
  const staffUser = await User.findById(registration.body.user.id);
  await Membership.create({
    userId: staffUser._id,
    orgId: owner.orgId,
    role: "staff",
    status: "active",
  });
  staffUser.lastActiveOrgId = owner.orgId;
  await staffUser.save();
  const login = await request(app)
    .post("/api/auth/login")
    .send({
      email: registration.body.user.email,
      password: "correct-horse-battery",
      orgId: owner.orgId,
    })
    .expect(200);
  return { token: login.body.accessToken, userId: registration.body.user.id };
}

async function createOtherOrganization(owner) {
  const organization = await Organization.create({
    shopName: `Other tenant ${sequence}`,
    ownerUserId: owner.userId,
  });
  await Membership.create({
    userId: owner.userId,
    orgId: organization._id,
    role: "owner",
    status: "active",
  });
  await Location.create({
    orgId: organization._id,
    name: "Other Main",
    isDefault: true,
    isActive: true,
  });
  const signedIn = await request(app)
    .post("/api/auth/login")
    .send({
      email: owner.email,
      password: "correct-horse-battery",
      orgId: String(organization._id),
    })
    .expect(200);
  return { id: String(organization._id), token: signedIn.body.accessToken };
}

async function seedProductRecords(orgId, userId, count) {
  const records = Array.from({ length: count }, (_, index) => ({
    orgId,
    name: `Seed product ${index}`,
    sku: `SEED-${sequence}-${index}`,
    unit: "pcs",
    price: 100,
    costPrice: 25,
    reorderLevel: 0,
    hasVariants: false,
    isActive: true,
    deletedAt: null,
    createdBy: userId,
  }));
  await Product.insertMany(records);
}

test("product creation initializes zero stock, supports edits and archives softly", async () => {
  const owner = await registerOwner();
  const created = await postProduct(owner.token).expect(201);
  const productId = created.body.product.id;
  assert.equal(created.body.product.totalStock, 0);

  const stock = await StockLevel.findOne({ orgId: owner.orgId, productId });
  assert.equal(stock.quantity, 0);
  assert.equal(stock.variantId, null);

  const edited = await request(app)
    .patch(`/api/products/${productId}`)
    .set(authorized(owner.token))
    .send({ name: "Updated Widget", price: 2000 })
    .expect(200);
  assert.equal(edited.body.product.name, "Updated Widget");
  assert.equal(edited.body.product.price, 2000);

  await request(app)
    .delete(`/api/products/${productId}`)
    .set(authorized(owner.token))
    .expect(200);
  const archived = await Product.findById(productId).lean();
  assert.equal(archived.isActive, false);
  assert.ok(archived.deletedAt instanceof Date);
});

test("SKU uniqueness spans products and variants within a tenant but not tenants", async () => {
  const owner = await registerOwner();
  const existing = await postProduct(owner.token, {
    sku: "SHARED-SKU",
    hasVariants: true,
  }).expect(201);
  const categoryVariant = await request(app)
    .post(`/api/products/${existing.body.product.id}/variants`)
    .set(authorized(owner.token))
    .send({ sku: "SHARED-SKU", attributes: { size: "M" } })
    .expect(409);
  assert.equal(categoryVariant.body.error.code, "SKU_IN_USE");

  const duplicate = await postProduct(owner.token, { sku: "SHARED-SKU" }).expect(409);
  assert.equal(duplicate.body.error.code, "SKU_IN_USE");

  const otherTenant = await createOtherOrganization(owner);
  await postProduct(otherTenant.token, { sku: "SHARED-SKU" }).expect(201);
});

test("categories and variants are manageable and create variant stock at zero", async () => {
  const owner = await registerOwner();
  const categoryResponse = await request(app)
    .post("/api/categories")
    .set(authorized(owner.token))
    .send({ name: "Housewares" })
    .expect(201);
  const categoryId = categoryResponse.body.category.id;
  const updatedCategory = await request(app)
    .patch(`/api/categories/${categoryId}`)
    .set(authorized(owner.token))
    .send({ name: "Home goods" })
    .expect(200);
  assert.equal(updatedCategory.body.category.name, "Home goods");

  const product = await postProduct(owner.token, {
    sku: "VARIANT-PRODUCT",
    categoryId,
    hasVariants: true,
  }).expect(201);
  const variantResponse = await request(app)
    .post(`/api/products/${product.body.product.id}/variants`)
    .set(authorized(owner.token))
    .send({ sku: "VARIANT-M", attributes: { size: "M", color: "Green" } })
    .expect(201);
  const variant = variantResponse.body.variant;
  assert.equal(variant.sku, "VARIANT-M");
  assert.equal(
    await StockLevel.countDocuments({
      orgId: owner.orgId,
      productId: product.body.product.id,
      variantId: variant.id,
      quantity: 0,
    }),
    1
  );
  const updatedVariant = await request(app)
    .patch(`/api/products/${product.body.product.id}/variants/${variant.id}`)
    .set(authorized(owner.token))
    .send({ attributes: { size: "L", color: "Green" } })
    .expect(200);
  assert.equal(updatedVariant.body.variant.attributes.size, "L");
  await request(app)
    .delete(`/api/products/${product.body.product.id}/variants/${variant.id}`)
    .set(authorized(owner.token))
    .expect(200);
  const listed = await request(app)
    .get("/api/products")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(listed.body.products[0].categoryId, categoryId);

  await request(app)
    .delete(`/api/categories/${categoryId}`)
    .set(authorized(owner.token))
    .expect(409);
});

test("cross-tenant product reads and foreign category or location references return 404", async () => {
  const owner = await registerOwner();
  const otherTenant = await createOtherOrganization(owner);
  const foreignCategory = await request(app)
    .post("/api/categories")
    .set(authorized(otherTenant.token))
    .send({ name: "Foreign category" })
    .expect(201);
  const foreignProduct = await postProduct(otherTenant.token, { sku: "FOREIGN-PRODUCT" }).expect(201);

  await request(app)
    .get(`/api/products/${foreignProduct.body.product.id}`)
    .set(authorized(owner.token))
    .expect(404);
  await postProduct(owner.token, {
    sku: "BAD-CATEGORY",
    categoryId: foreignCategory.body.category.id,
  }).expect(404);

  const foreignLocation = await Location.findOne({ orgId: otherTenant.id });
  await request(app)
    .get(`/api/inventory?locationId=${foreignLocation._id}`)
    .set(authorized(owner.token))
    .expect(404);
});

test("staff can read inventory but cannot manage catalog or see cost valuation", async () => {
  const owner = await registerOwner();
  const product = await postProduct(owner.token, { sku: "STAFF-VIEW" }).expect(201);
  sequence += 1;
  const staffRegistration = await request(app)
    .post("/api/auth/register")
    .send({
      shopName: "Staff Test Shop",
      name: "Staff User",
      email: `staff${sequence}@inventory-test.example`,
      password: "correct-horse-battery",
    })
    .expect(201);
  const staffUser = await User.findById(staffRegistration.body.user.id);
  await Membership.create({
    userId: staffUser._id,
    orgId: owner.orgId,
    role: "staff",
    status: "active",
  });
  staffUser.lastActiveOrgId = owner.orgId;
  await staffUser.save();
  const staffLogin = await request(app)
    .post("/api/auth/login")
    .send({
      email: staffRegistration.body.user.email,
      password: "correct-horse-battery",
      orgId: owner.orgId,
    })
    .expect(200);
  const token = staffLogin.body.accessToken;

  await request(app).get("/api/products").set(authorized(token)).expect(200)
    .then(({ body }) => {
      assert.equal(body.products[0].costPrice, undefined);
    });
  await request(app).get(`/api/products/${product.body.product.id}`).set(authorized(token)).expect(200)
    .then(({ body }) => {
      assert.equal(body.product.costPrice, undefined);
    });
  await request(app).post("/api/products").set(authorized(token)).send(productInput({ sku: "STAFF-ADD" })).expect(403);
  await request(app).get("/api/dashboard/summary").set(authorized(token)).expect(200)
    .then(({ body }) => {
      assert.equal(body.summary.stockValuationPaise, undefined);
    });
});

test("strict validation rejects negative prices and direct quantity updates", async () => {
  const owner = await registerOwner();
  await postProduct(owner.token, { sku: "NEGATIVE-PRICE", price: -1 }).expect(400);
  await postProduct(owner.token, { sku: "DIRECT-QUANTITY", quantity: 50 }).expect(400);

  const created = await postProduct(owner.token, { sku: "NO-QUANTITY-PATCH" }).expect(201);
  await request(app)
    .patch(`/api/products/${created.body.product.id}`)
    .set(authorized(owner.token))
    .send({ quantity: 12 })
    .expect(400);
  await request(app)
    .get("/api/inventory?quantity=-1")
    .set(authorized(owner.token))
    .expect(400);
});

test("free plan limits active products and locations", async () => {
  const owner = await registerOwner();
  await seedProductRecords(owner.orgId, owner.userId, 50);
  const capped = await postProduct(owner.token, { sku: "OVER-LIMIT" }).expect(403);
  assert.equal(capped.body.error.code, "PLAN_LIMIT_REACHED");

  const locationCapped = await request(app)
    .post("/api/locations")
    .set(authorized(owner.token))
    .send({ name: "Extra location" })
    .expect(403);
  assert.equal(locationCapped.body.error.code, "PLAN_LIMIT_REACHED");
});

test("location creation, default switching, deactivation and reactivation preserve zero stock", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "business" } });
  const product = await postProduct(owner.token, { sku: "LOCATION-STOCK" }).expect(201);
  const created = await request(app)
    .post("/api/locations")
    .set(authorized(owner.token))
    .send({ name: "Warehouse" })
    .expect(201);
  const locationId = created.body.location.id;
  assert.equal(await StockLevel.countDocuments({ productId: product.body.product.id }), 2);

  await request(app)
    .patch(`/api/locations/${locationId}`)
    .set(authorized(owner.token))
    .send({ isDefault: true })
    .expect(200);
  const defaultSwitched = await request(app)
    .get("/api/locations?includeInactive=true")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(defaultSwitched.body.allLocations.filter((location) => location.isDefault).length, 1);
  assert.equal(defaultSwitched.body.allLocations.find((location) => location.id === locationId).isDefault, true);

  await request(app)
    .patch(`/api/locations/${locationId}`)
    .set(authorized(owner.token))
    .send({ isActive: false })
    .expect(200);
  const deactivated = await request(app)
    .get("/api/locations?includeInactive=true")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(deactivated.body.allLocations.find((location) => location.id === locationId).isActive, false);
  assert.equal(deactivated.body.locations.filter((location) => location.isDefault).length, 1);

  await request(app)
    .patch(`/api/locations/${locationId}`)
    .set(authorized(owner.token))
    .send({ isActive: true })
    .expect(200);
  assert.equal(
    await StockLevel.countDocuments({
      productId: product.body.product.id,
      locationId,
      quantity: 0,
    }),
    1
  );
});

test("concurrent product creation cannot exceed the active plan limit", async () => {
  const owner = await registerOwner();
  await seedProductRecords(owner.orgId, owner.userId, 49);
  const results = await Promise.all([
    postProduct(owner.token, { sku: "CONCURRENT-A" }),
    postProduct(owner.token, { sku: "CONCURRENT-B" }),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 403]);
  assert.equal(await Product.countDocuments({ orgId: owner.orgId, isActive: true }), 50);
});

test("inventory pagination, filters and dashboard totals use tenant stock records", async () => {
  const owner = await registerOwner();
  const low = await postProduct(owner.token, {
    name: "Widget low",
    sku: "WIDGET-LOW",
    costPrice: 100,
    reorderLevel: 5,
  }).expect(201);
  const empty = await postProduct(owner.token, {
    name: "Widget empty",
    sku: "WIDGET-EMPTY",
    costPrice: 200,
    reorderLevel: 5,
  }).expect(201);
  const available = await postProduct(owner.token, {
    name: "Widget available",
    sku: "WIDGET-AVAILABLE",
    costPrice: 300,
    reorderLevel: 5,
  }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  await StockLevel.updateOne({ productId: low.body.product.id }, { $set: { quantity: 3 } });
  await StockLevel.updateOne({ productId: available.body.product.id }, { $set: { quantity: 7 } });

  const lowRows = await request(app)
    .get("/api/inventory?stockStatus=low_stock&search=Widget")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(lowRows.body.pagination.total, 1);
  assert.equal(lowRows.body.items[0].productId, low.body.product.id);
  assert.equal(lowRows.body.items[0].stockStatus, "low_stock");

  const page = await request(app)
    .get("/api/inventory?page=2&limit=1&sort=sku")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(page.body.pagination.page, 2);
  assert.equal(page.body.items.length, 1);

  const summary = await request(app)
    .get("/api/dashboard/summary")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(summary.body.summary.totalProducts, 3);
  assert.equal(summary.body.summary.totalStockUnits, 10);
  assert.equal(summary.body.summary.lowStockItems, 1);
  assert.equal(summary.body.summary.outOfStockItems, 1);
  assert.equal(summary.body.summary.stockValuationPaise, 2400);
  assert.equal(await StockLevel.countDocuments({ locationId: location._id, quantity: 0 }), 1);
  assert.equal(await StockLevel.findOne({ productId: empty.body.product.id }).then((record) => record.quantity), 0);
});

test("stock operations record immutable before-and-after history and update low-stock state", async () => {
  const owner = await registerOwner();
  const product = await postProduct(owner.token, {
    sku: "LEDGER-LIFECYCLE",
    reorderLevel: 5,
  }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const target = {
    productId: product.body.product.id,
    locationId: String(location._id),
    variantId: null,
  };

  const restock = await postMovement(owner.token, "restock", {
    ...target,
    quantity: 10,
    referenceNumber: "PO-100",
  }).expect(201);
  assert.equal(restock.body.movement.movementType, "RESTOCK");
  assert.equal(restock.body.movement.quantityDelta, 10);
  assert.equal(restock.body.movement.quantityBefore, 0);
  assert.equal(restock.body.movement.quantityAfter, 10);
  assert.equal(restock.body.movement.referenceNumber, "PO-100");

  const sale = await postMovement(owner.token, "sell", { ...target, quantity: 3 }).expect(201);
  assert.equal(sale.body.movement.quantityDelta, -3);
  assert.equal(sale.body.movement.quantityBefore, 10);
  assert.equal(sale.body.movement.quantityAfter, 7);

  const damage = await postMovement(owner.token, "damage", {
    ...target,
    quantity: 2,
    reason: "Packaging damaged",
  }).expect(201);
  assert.equal(damage.body.movement.quantityAfter, 5);
  const atThreshold = await request(app)
    .get("/api/inventory?stockStatus=low_stock")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(atThreshold.body.items[0].quantity, 5);

  const adjustment = await postMovement(owner.token, "adjust", {
    ...target,
    quantity: 3,
    reason: "Physical count",
  }).expect(201);
  assert.equal(adjustment.body.movement.quantityDelta, -2);
  assert.equal(adjustment.body.movement.quantityBefore, 5);
  assert.equal(adjustment.body.movement.quantityAfter, 3);

  const level = await StockLevel.findOne({ productId: product.body.product.id });
  assert.equal(level.quantity, 3);
  assert.equal(level.lowAlertOpen, true);
  assert.equal(await StockLog.countDocuments({ orgId: owner.orgId }), 4);

  await postMovement(owner.token, "restock", { ...target, quantity: 3 }).expect(201);
  assert.equal((await StockLevel.findOne({ productId: product.body.product.id })).lowAlertOpen, false);
});

test("stock operations reject invalid quantities, missing reasons and overselling", async () => {
  const owner = await registerOwner();
  const product = await postProduct(owner.token, { sku: "LEDGER-VALIDATION" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const target = {
    productId: product.body.product.id,
    locationId: String(location._id),
    variantId: null,
  };

  await postMovement(owner.token, "restock", { ...target, quantity: 0 }).expect(400);
  await postMovement(owner.token, "sell", { ...target, quantity: -1 }).expect(400);
  await postMovement(owner.token, "sell", { ...target, quantity: 1.5 }).expect(400);
  await postMovement(owner.token, "restock", {
    ...target,
    quantity: Number.MAX_SAFE_INTEGER + 1,
  }).expect(400);
  await postMovement(owner.token, "damage", { ...target, quantity: 1 }).expect(400);
  await postMovement(owner.token, "adjust", { ...target, quantity: -1, reason: "Count" }).expect(400);
  await postMovement(owner.token, "sell", { ...target, quantity: 1 }).expect(409);
  assert.equal((await StockLevel.findOne({ productId: product.body.product.id })).quantity, 0);
  assert.equal(await StockLog.countDocuments({ orgId: owner.orgId }), 0);
});

test("stock operation idempotency returns the original movement and rejects key reuse", async () => {
  const owner = await registerOwner();
  const product = await postProduct(owner.token, { sku: "LEDGER-IDEMPOTENCY" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const input = {
    productId: product.body.product.id,
    locationId: String(location._id),
    variantId: null,
    quantity: 4,
    idempotencyKey: randomUUID(),
  };

  const original = await postMovement(owner.token, "restock", input).expect(201);
  const retry = await postMovement(owner.token, "restock", input).expect(200);
  assert.equal(retry.body.idempotent, true);
  assert.equal(retry.body.movement._id, original.body.movement._id);
  await postMovement(owner.token, "restock", { ...input, quantity: 5 }).expect(409);
  assert.equal((await StockLevel.findOne({ productId: product.body.product.id })).quantity, 4);
  assert.equal(await StockLog.countDocuments({ orgId: owner.orgId }), 1);
});

test("concurrent sales cannot oversell stock", async () => {
  const owner = await registerOwner();
  const product = await postProduct(owner.token, { sku: "LEDGER-CONCURRENCY" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const target = {
    productId: product.body.product.id,
    locationId: String(location._id),
    variantId: null,
  };
  await postMovement(owner.token, "restock", { ...target, quantity: 5 }).expect(201);

  const sales = await Promise.all([
    postMovement(owner.token, "sell", { ...target, quantity: 4 }),
    postMovement(owner.token, "sell", { ...target, quantity: 4 }),
  ]);
  assert.deepEqual(sales.map((response) => response.status).sort(), [201, 409]);
  assert.equal((await StockLevel.findOne({ productId: product.body.product.id })).quantity, 1);
  assert.equal(await StockLog.countDocuments({ orgId: owner.orgId }), 2);
});

test("stock-level updates roll back when appending the movement log fails", async () => {
  const owner = await registerOwner();
  const product = await postProduct(owner.token, { sku: "LEDGER-ROLLBACK" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const originalCreate = StockLog.create;
  StockLog.create = async () => {
    throw new Error("Injected movement-log write failure");
  };

  try {
    await postMovement(owner.token, "restock", {
      productId: product.body.product.id,
      locationId: String(location._id),
      variantId: null,
      quantity: 6,
    }).expect(500);
  } finally {
    StockLog.create = originalCreate;
  }

  assert.equal((await StockLevel.findOne({ productId: product.body.product.id })).quantity, 0);
  assert.equal(await StockLog.countDocuments({ orgId: owner.orgId }), 0);
});

test("stock operation permissions and references are tenant-scoped", async () => {
  const owner = await registerOwner();
  const otherTenant = await createOtherOrganization(owner);
  const localProduct = await postProduct(owner.token, { sku: "LOCAL-STOCK" }).expect(201);
  const foreignProduct = await postProduct(otherTenant.token, { sku: "FOREIGN-STOCK" }).expect(201);
  const localLocation = await Location.findOne({ orgId: owner.orgId });
  const foreignLocation = await Location.findOne({ orgId: otherTenant.id });
  const foreignInput = {
    productId: foreignProduct.body.product.id,
    locationId: String(foreignLocation._id),
    variantId: null,
    quantity: 1,
  };

  await postMovement(owner.token, "restock", foreignInput).expect(404);
  const foreignMovement = await postMovement(otherTenant.token, "restock", foreignInput).expect(201);
  const localHistory = await request(app)
    .get("/api/stock/movements")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(localHistory.body.pagination.total, 0);
  await request(app)
    .get(`/api/stock/movements/${foreignMovement.body.movement._id}`)
    .set(authorized(owner.token))
    .expect(404);
  await postMovement(owner.token, "restock", {
    productId: localProduct.body.product.id,
    locationId: String(foreignLocation._id),
    variantId: null,
    quantity: 1,
  }).expect(404);

  const staff = await createStaffMember(owner);
  const localInput = {
    productId: localProduct.body.product.id,
    locationId: String(localLocation._id),
    variantId: null,
    quantity: 2,
  };
  await postMovement(staff.token, "adjust", { ...localInput, reason: "Count" }).expect(403);
  await postMovement(staff.token, "damage", { ...localInput, reason: "Damaged" }).expect(403);
  const result = await postMovement(staff.token, "restock", localInput).expect(201);
  assert.equal(result.body.movement.costPrice, undefined);
  await postMovement(staff.token, "sell", {
    ...localInput,
    quantity: 1,
  }).expect(201);
  await request(app).get("/api/stock/movements").set(authorized(staff.token)).expect(200);
});

test("variant and location movements stay isolated and history filters use real ledger entries", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "business" } });
  const product = await postProduct(owner.token, {
    sku: "LEDGER-VARIANT",
    hasVariants: true,
  }).expect(201);
  const variantResponse = await request(app)
    .post(`/api/products/${product.body.product.id}/variants`)
    .set(authorized(owner.token))
    .send({ sku: "LEDGER-VARIANT-M", attributes: { size: "M" } })
    .expect(201);
  const variant = variantResponse.body.variant;
  const locationResponse = await request(app)
    .post("/api/locations")
    .set(authorized(owner.token))
    .send({ name: "Ledger warehouse" })
    .expect(201);
  const firstLocation = await Location.findOne({ orgId: owner.orgId, isDefault: true });

  await postMovement(owner.token, "restock", {
    productId: product.body.product.id,
    variantId: variant.id,
    locationId: locationResponse.body.location.id,
    quantity: 8,
  }).expect(201);
  await postMovement(owner.token, "restock", {
    productId: product.body.product.id,
    variantId: variant.id,
    locationId: String(firstLocation._id),
    quantity: 2,
  }).expect(201);
  const history = await request(app)
    .get(`/api/stock/movements?movementType=RESTOCK&search=LEDGER-VARIANT-M&locationId=${locationResponse.body.location.id}`)
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(history.body.pagination.total, 1);
  assert.equal(history.body.movements[0].variant.sku, "LEDGER-VARIANT-M");
  assert.equal(history.body.movements[0].location.name, "Ledger warehouse");
  const page = await request(app)
    .get("/api/stock/movements?search=LEDGER-VARIANT-M&page=1&limit=1")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(page.body.pagination.total, 2);
  assert.equal(page.body.movements.length, 1);
  const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const dateFiltered = await request(app)
    .get(`/api/stock/movements?startDate=${encodeURIComponent(future)}`)
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(dateFiltered.body.pagination.total, 0);

  assert.equal(await StockLevel.findOne({
    orgId: owner.orgId,
    productId: product.body.product.id,
    variantId: variant.id,
    locationId: firstLocation._id,
  }).then((level) => level.quantity), 2);
  assert.equal(await StockLevel.findOne({
    orgId: owner.orgId,
    productId: product.body.product.id,
    variantId: variant.id,
    locationId: locationResponse.body.location.id,
  }).then((level) => level.quantity), 8);

  const dashboard = await request(app)
    .get("/api/dashboard/summary")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(dashboard.body.summary.totalStockUnits, 10);
  assert.ok(dashboard.body.summary.movementTrends.some((day) => day.stockIn === 10));
  await request(app)
    .get(`/api/stock/movements/${history.body.movements[0]._id}`)
    .set(authorized(owner.token))
    .expect(200);
  await request(app)
    .patch(`/api/stock/movements/${history.body.movements[0]._id}`)
    .set(authorized(owner.token))
    .send({ quantityAfter: 500 })
    .expect(404);
  await request(app)
    .delete(`/api/stock/movements/${history.body.movements[0]._id}`)
    .set(authorized(owner.token))
    .expect(404);
  assert.equal(await StockLog.countDocuments({ orgId: owner.orgId }), 2);
});
