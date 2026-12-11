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
let receivePurchaseOrderService;
let User;
let Organization;
let Membership;
let Location;
let RefreshToken;
let Category;
let Product;
let ProductVariant;
let Supplier;
let PurchaseOrder;
let PurchaseOrderReceipt;
let Counter;
let StockLevel;
let StockLog;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  process.env.MONGODB_URI = replSet.getUri();

  ({ createApp: createApplication } = await import("../src/app.js"));
  ({ receivePurchaseOrder: receivePurchaseOrderService } = await import("../src/services/purchaseOrderService.js"));
  ({ default: User } = await import("../src/models/User.js"));
  ({ default: Organization } = await import("../src/models/Organization.js"));
  ({ default: Membership } = await import("../src/models/Membership.js"));
  ({ default: Location } = await import("../src/models/Location.js"));
  ({ default: RefreshToken } = await import("../src/models/RefreshToken.js"));
  ({ default: Category } = await import("../src/models/Category.js"));
  ({ default: Product } = await import("../src/models/Product.js"));
  ({ default: ProductVariant } = await import("../src/models/ProductVariant.js"));
  ({ default: Supplier } = await import("../src/models/Supplier.js"));
  ({ default: PurchaseOrder } = await import("../src/models/PurchaseOrder.js"));
  ({ default: PurchaseOrderReceipt } = await import("../src/models/PurchaseOrderReceipt.js"));
  ({ default: Counter } = await import("../src/models/Counter.js"));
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
    Supplier.init(),
    PurchaseOrder.init(),
    PurchaseOrderReceipt.init(),
    Counter.init(),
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
    Supplier.deleteMany({}),
    PurchaseOrder.deleteMany({}),
    PurchaseOrderReceipt.deleteMany({}),
    Counter.deleteMany({}),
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

function supplierInput(overrides = {}) {
  return {
    name: `Supplier ${sequence}`,
    contactName: "Ravi Kumar",
    email: `supplier${sequence}@inventory-test.example`,
    phone: "+91 9876543210",
    gstin: "27AAPFU0939F1ZV",
    address: "12 Market Road",
    leadTimeDays: 4,
    ...overrides,
  };
}

function postSupplier(token, overrides = {}) {
  return request(app)
    .post("/api/suppliers")
    .set(authorized(token))
    .send(supplierInput(overrides));
}

function postProduct(token, overrides = {}) {
  return request(app)
    .post("/api/products")
    .set(authorized(token))
    .send(productInput(overrides));
}

function purchaseOrderInput(supplierId, locationId, productId, overrides = {}) {
  return {
    supplierId,
    locationId,
    items: [{ productId, qtyOrdered: 3, unitCost: 199 }],
    ...overrides,
  };
}

function postPurchaseOrder(token, input) {
  const { idempotencyKey = randomUUID(), ...payload } = input;
  return request(app)
    .post("/api/purchase-orders")
    .set(authorized(token))
    .send({ ...payload, idempotencyKey });
}

function receivePurchaseOrder(token, purchaseOrderId, input) {
  return request(app)
    .post(`/api/purchase-orders/${purchaseOrderId}/receive`)
    .set(authorized(token))
    .send(input);
}

function postMovement(token, operation, input) {
  const { idempotencyKey = randomUUID(), ...payload } = input;
  return request(app)
    .post(`/api/stock/${operation}`)
    .set(authorized(token))
    .send({ ...payload, idempotencyKey });
}

async function createStaffMember(owner, role = "staff") {
  sequence += 1;
  const registration = await request(app)
    .post("/api/auth/register")
    .send({
      shopName: `${role} Test Shop`,
      name: `${role} User`,
      email: `staff${sequence}@inventory-test.example`,
      password: "correct-horse-battery",
    })
    .expect(201);
  const staffUser = await User.findById(registration.body.user.id);
  await Membership.create({
    userId: staffUser._id,
    orgId: owner.orgId,
    role,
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

test("supplier CRUD searches, paginates, updates and soft-archives tenant records", async () => {
  const owner = await registerOwner();
  const first = await postSupplier(owner.token, { name: "Alpha Supply" }).expect(201);
  await postSupplier(owner.token, { name: "Beta Supply" }).expect(201);

  assert.equal(first.body.supplier.name, "Alpha Supply");
  assert.equal(first.body.supplier.email, `supplier${sequence}@inventory-test.example`);
  assert.equal(first.body.supplier.orgId, undefined);
  const detail = await request(app)
    .get(`/api/suppliers/${first.body.supplier.id}`)
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(detail.body.supplier.id, first.body.supplier.id);

  const firstPage = await request(app)
    .get("/api/suppliers?search=Supply&limit=1&page=1")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(firstPage.body.pagination.total, 2);
  assert.equal(firstPage.body.pagination.totalPages, 2);
  assert.equal(firstPage.body.suppliers[0].name, "Alpha Supply");

  const secondPage = await request(app)
    .get("/api/suppliers?search=Supply&limit=1&page=2")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(secondPage.body.suppliers[0].name, "Beta Supply");

  const updated = await request(app)
    .patch(`/api/suppliers/${first.body.supplier.id}`)
    .set(authorized(owner.token))
    .send({ name: "Alpha Wholesale", leadTimeDays: 7 })
    .expect(200);
  assert.equal(updated.body.supplier.name, "Alpha Wholesale");
  assert.equal(updated.body.supplier.leadTimeDays, 7);

  await request(app)
    .delete(`/api/suppliers/${first.body.supplier.id}`)
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(
    await Supplier.findById(first.body.supplier.id).then((supplier) => supplier.isActive),
    false
  );
  await request(app)
    .get(`/api/suppliers/${first.body.supplier.id}`)
    .set(authorized(owner.token))
    .expect(404);
  const active = await request(app)
    .get("/api/suppliers")
    .set(authorized(owner.token))
    .expect(200);
  assert.deepEqual(active.body.suppliers.map((supplier) => supplier.name), ["Beta Supply"]);
});

test("supplier write permissions allow owners and managers but keep staff read-only", async () => {
  const owner = await registerOwner();
  const created = await postSupplier(owner.token).expect(201);
  const staff = await createStaffMember(owner);
  const manager = await createStaffMember(owner);
  await Membership.updateOne(
    { userId: manager.userId, orgId: owner.orgId },
    { $set: { role: "manager" } }
  );

  await request(app)
    .get("/api/suppliers")
    .set(authorized(staff.token))
    .expect(200);
  await postSupplier(staff.token, { name: "Staff Attempt" }).expect(403);
  await request(app)
    .patch(`/api/suppliers/${created.body.supplier.id}`)
    .set(authorized(staff.token))
    .send({ name: "Staff Update" })
    .expect(403);
  await request(app)
    .delete(`/api/suppliers/${created.body.supplier.id}`)
    .set(authorized(staff.token))
    .expect(403);

  await request(app)
    .patch(`/api/suppliers/${created.body.supplier.id}`)
    .set(authorized(manager.token))
    .send({ name: "Manager Update" })
    .expect(200);
  await postSupplier(manager.token, { name: "Manager-created supplier" }).expect(201);
});

test("supplier endpoints and product links are isolated to the active tenant", async () => {
  const owner = await registerOwner();
  const created = await postSupplier(owner.token, { name: "Tenant A Supplier" }).expect(201);
  const otherTenant = await createOtherOrganization(owner);

  const otherSupplier = await postSupplier(otherTenant.token, {
    name: "Tenant B Supplier",
  }).expect(201);
  const otherList = await request(app)
    .get("/api/suppliers")
    .set(authorized(otherTenant.token))
    .expect(200);
  assert.deepEqual(otherList.body.suppliers.map((supplier) => supplier.id), [
    otherSupplier.body.supplier.id,
  ]);
  await request(app)
    .get(`/api/suppliers/${created.body.supplier.id}`)
    .set(authorized(otherTenant.token))
    .expect(404);
  await request(app)
    .patch(`/api/suppliers/${created.body.supplier.id}`)
    .set(authorized(otherTenant.token))
    .send({ name: "Cross-tenant update" })
    .expect(404);
  await request(app)
    .delete(`/api/suppliers/${created.body.supplier.id}`)
    .set(authorized(otherTenant.token))
    .expect(404);
  await postProduct(otherTenant.token, {
    sku: "CROSS-TENANT-SUPPLIER",
    supplierId: created.body.supplier.id,
  }).expect(404);
  const otherProduct = await postProduct(otherTenant.token, {
    sku: "TENANT-B-UNLINKED",
  }).expect(201);
  await request(app)
    .patch(`/api/products/${otherProduct.body.product.id}`)
    .set(authorized(otherTenant.token))
    .send({ supplierId: created.body.supplier.id })
    .expect(404);
  await request(app)
    .get(`/api/products?supplierId=${created.body.supplier.id}`)
    .set(authorized(otherTenant.token))
    .expect(404);
});

test("supplier validation rejects malformed fields, queries and uncontrolled status changes", async () => {
  const owner = await registerOwner();
  await postSupplier(owner.token, { email: "not-an-email" }).expect(400);
  await postSupplier(owner.token, { gstin: "INVALID-GSTIN" }).expect(400);
  await postSupplier(owner.token, { phone: "call me" }).expect(400);
  await postSupplier(owner.token, { isActive: false }).expect(400);
  await postSupplier(owner.token, { name: "" }).expect(400);
  await request(app)
    .get("/api/suppliers?page=0")
    .set(authorized(owner.token))
    .expect(400);
  await request(app)
    .get("/api/suppliers?unexpected=value")
    .set(authorized(owner.token))
    .expect(400);
});

test("free supplier limit is concurrency-safe and Pro and Business plans are unlimited", async () => {
  const freeOwner = await registerOwner();
  await Supplier.insertMany(
    Array.from({ length: 4 }, (_, index) => ({
      orgId: freeOwner.orgId,
      name: `Seeded Supplier ${index}`,
    }))
  );
  const concurrentResults = await Promise.all([
    postSupplier(freeOwner.token, { name: "Concurrent Supplier A" }),
    postSupplier(freeOwner.token, { name: "Concurrent Supplier B" }),
  ]);
  assert.deepEqual(
    concurrentResults.map((result) => result.status).sort(),
    [201, 403]
  );
  assert.equal(
    await Supplier.countDocuments({ orgId: freeOwner.orgId, isActive: true }),
    5
  );

  for (const plan of ["pro", "business"]) {
    const owner = await registerOwner();
    await Organization.updateOne({ _id: owner.orgId }, { $set: { plan } });
    for (let index = 0; index < 6; index += 1) {
      await postSupplier(owner.token, { name: `${plan} Supplier ${index}` }).expect(201);
    }
  }
});

test("products can link only active same-tenant suppliers and block archiving while linked", async () => {
  const owner = await registerOwner();
  const supplier = await postSupplier(owner.token, { name: "Catalog Supplier" }).expect(201);
  const otherSupplier = await postSupplier(owner.token, { name: "Alternate Supplier" }).expect(201);
  const product = await postProduct(owner.token, {
    sku: "SUPPLIER-LINKED-PRODUCT",
    supplierId: supplier.body.supplier.id,
  }).expect(201);
  await postProduct(owner.token, {
    sku: "SUPPLIER-FILTER-OTHER",
    supplierId: otherSupplier.body.supplier.id,
  }).expect(201);
  assert.equal(product.body.product.supplierId, supplier.body.supplier.id);

  const filtered = await request(app)
    .get(`/api/products?supplierId=${supplier.body.supplier.id}`)
    .set(authorized(owner.token))
    .expect(200);
  assert.deepEqual(
    filtered.body.products.map((item) => item.id),
    [product.body.product.id]
  );

  await request(app)
    .delete(`/api/suppliers/${supplier.body.supplier.id}`)
    .set(authorized(owner.token))
    .expect(409);
  await request(app)
    .patch(`/api/products/${product.body.product.id}`)
    .set(authorized(owner.token))
    .send({ supplierId: otherSupplier.body.supplier.id })
    .expect(200);
  await request(app)
    .patch(`/api/products/${product.body.product.id}`)
    .set(authorized(owner.token))
    .send({ supplierId: null })
    .expect(200);
  await request(app)
    .delete(`/api/suppliers/${supplier.body.supplier.id}`)
    .set(authorized(owner.token))
    .expect(200);
  await postProduct(owner.token, {
    sku: "ARCHIVED-SUPPLIER-LINK",
    supplierId: supplier.body.supplier.id,
  }).expect(404);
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

test("purchase orders support draft edits, tenant-scoped listing and valid lifecycle transitions", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "pro" } });
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, { sku: "PO-LIFECYCLE" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });

  const created = await postPurchaseOrder(
    owner.token,
    purchaseOrderInput(
      supplier.body.supplier.id,
      String(location._id),
      product.body.product.id,
      {
        items: [
          { productId: product.body.product.id, qtyOrdered: 3, unitCost: 199 },
          { productId: product.body.product.id, qtyOrdered: 2, unitCost: 301 },
        ],
      }
    )
  ).expect(201);
  const order = created.body.purchaseOrder;
  assert.match(order.poNumber, /^PO-\d{4}-\d{4}$/);
  assert.equal(order.status, "draft");
  assert.equal(order.totalCost, 1199);
  assert.deepEqual(order.items.map((item) => item.qtyReceived), [0, 0]);

  const listed = await request(app)
    .get(`/api/purchase-orders?search=${order.poNumber}&status=draft&page=1&limit=5`)
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(listed.body.pagination.total, 1);
  assert.equal(listed.body.purchaseOrders[0].id, order.id);

  const edited = await request(app)
    .patch(`/api/purchase-orders/${order.id}`)
    .set(authorized(owner.token))
    .send({
      items: [{ productId: product.body.product.id, qtyOrdered: 4, unitCost: 300 }],
    })
    .expect(200);
  assert.equal(edited.body.purchaseOrder.totalCost, 1200);
  assert.equal(edited.body.purchaseOrder.items[0].qtyReceived, 0);

  const detail = await request(app)
    .get(`/api/purchase-orders/${order.id}`)
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(detail.body.purchaseOrder.id, order.id);

  const sent = await request(app)
    .post(`/api/purchase-orders/${order.id}/send`)
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(sent.body.purchaseOrder.status, "sent");
  assert.ok(sent.body.purchaseOrder.sentAt);
  await request(app)
    .patch(`/api/purchase-orders/${order.id}`)
    .set(authorized(owner.token))
    .send({ items: [{ productId: product.body.product.id, qtyOrdered: 1, unitCost: 1 }] })
    .expect(409);
  await request(app)
    .post(`/api/purchase-orders/${order.id}/send`)
    .set(authorized(owner.token))
    .expect(409);

  const cancelled = await request(app)
    .post(`/api/purchase-orders/${order.id}/cancel`)
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(cancelled.body.purchaseOrder.status, "cancelled");
  assert.ok(cancelled.body.purchaseOrder.cancelledAt);
  await receivePurchaseOrder(owner.token, order.id, {
    idempotencyKey: randomUUID(),
    items: [{ itemId: sent.body.purchaseOrder.items[0].id, quantity: 1 }],
  }).expect(409);
  await request(app)
    .post(`/api/purchase-orders/${order.id}/cancel`)
    .set(authorized(owner.token))
    .expect(409);
  const draftToCancel = await postPurchaseOrder(owner.token, purchaseOrderInput(
    supplier.body.supplier.id,
    String(location._id),
    product.body.product.id
  )).expect(201);
  const cancelledDraft = await request(app)
    .post(`/api/purchase-orders/${draftToCancel.body.purchaseOrder.id}/cancel`)
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(cancelledDraft.body.purchaseOrder.status, "cancelled");
  await request(app)
    .delete(`/api/purchase-orders/${order.id}`)
    .set(authorized(owner.token))
    .expect(404);
});

test("purchase order item model rejects received quantity above ordered quantity", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "pro" } });
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, { sku: "PO-ITEM-VALIDATION" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const created = await postPurchaseOrder(
    owner.token,
    purchaseOrderInput(
      supplier.body.supplier.id,
      String(location._id),
      product.body.product.id
    )
  ).expect(201);
  const purchaseOrder = await PurchaseOrder.findById(created.body.purchaseOrder.id);
  purchaseOrder.items[0].qtyReceived = purchaseOrder.items[0].qtyOrdered + 1;

  await assert.rejects(
    () => purchaseOrder.validate(),
    (error) =>
      error instanceof mongoose.Error.ValidationError &&
      Object.values(error.errors).some((validationError) =>
        validationError.path.endsWith("qtyReceived")
      )
  );

  const partiallyReceivedOrder = await PurchaseOrder.findById(created.body.purchaseOrder.id);
  partiallyReceivedOrder.items[0].qtyReceived = 2;
  await partiallyReceivedOrder.save();
  const reducedOrder = await PurchaseOrder.findById(created.body.purchaseOrder.id);
  reducedOrder.items[0].qtyOrdered = 1;
  await assert.rejects(
    () => reducedOrder.save(),
    (error) =>
      error instanceof mongoose.Error.ValidationError &&
      Object.values(error.errors).some((validationError) =>
        validationError.path.endsWith("qtyOrdered")
      )
  );
});

test("purchase order receiving supports partial and full receipts with idempotent retries", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "pro" } });
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, { sku: "PO-RECEIVING" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const created = await postPurchaseOrder(
    owner.token,
    purchaseOrderInput(
      supplier.body.supplier.id,
      String(location._id),
      product.body.product.id,
      {
        items: [
          { productId: product.body.product.id, qtyOrdered: 3, unitCost: 199 },
          { productId: product.body.product.id, qtyOrdered: 2, unitCost: 301 },
        ],
      }
    )
  ).expect(201);
  const orderId = created.body.purchaseOrder.id;
  const [firstItem, secondItem] = created.body.purchaseOrder.items;
  assert.notEqual(firstItem.id, secondItem.id);
  assert.match(firstItem.id, /^[a-f\d]{24}$/i);
  await receivePurchaseOrder(owner.token, orderId, {
    idempotencyKey: randomUUID(),
    items: [{ itemId: firstItem.id, quantity: 1 }],
  }).expect(409);
  await request(app)
    .post(`/api/purchase-orders/${orderId}/send`)
    .set(authorized(owner.token))
    .expect(200);

  const idempotencyKey = randomUUID();
  const firstReceiptInput = {
    idempotencyKey,
    items: [{ itemId: firstItem.id, quantity: 1 }],
  };
  const partial = await receivePurchaseOrder(owner.token, orderId, firstReceiptInput).expect(200);
  assert.equal(partial.body.purchaseOrder.status, "partially_received");
  assert.equal(partial.body.purchaseOrder.items[0].qtyReceived, 1);
  assert.equal(partial.body.receipt.items[0].quantity, 1);
  assert.equal(partial.body.receipt.performedBy, owner.userId);
  assert.equal(partial.body.idempotent, false);
  const receiptLog = await StockLog.findOne({
    orgId: owner.orgId,
    referenceNumber: created.body.purchaseOrder.poNumber,
  }).lean();
  assert.equal(String(receiptLog.performedBy), owner.userId);
  const partialFilterBeforeCompletion = await request(app)
    .get("/api/purchase-orders?status=partially_received")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(partialFilterBeforeCompletion.body.pagination.total, 1);

  const retry = await receivePurchaseOrder(owner.token, orderId, firstReceiptInput).expect(200);
  assert.equal(retry.body.idempotent, true);
  assert.equal(retry.body.receipt.id, partial.body.receipt.id);
  assert.equal(await PurchaseOrderReceipt.countDocuments({ orgId: owner.orgId }), 1);
  assert.equal(await StockLog.countDocuments({ orgId: owner.orgId }), 1);
  await receivePurchaseOrder(owner.token, orderId, {
    idempotencyKey,
    items: [{ itemId: firstItem.id, quantity: 2 }],
  }).expect(409);
  await receivePurchaseOrder(owner.token, orderId, {
    idempotencyKey: randomUUID(),
    items: [{ itemId: firstItem.id, quantity: 3 }],
  }).expect(409);
  await request(app)
    .post(`/api/purchase-orders/${orderId}/cancel`)
    .set(authorized(owner.token))
    .expect(409);

  const completedInput = {
    idempotencyKey: randomUUID(),
    items: [
      { itemId: firstItem.id, quantity: 2 },
      { itemId: secondItem.id, quantity: 2 },
    ],
  };
  const completed = await receivePurchaseOrder(owner.token, orderId, completedInput).expect(200);
  assert.equal(completed.body.purchaseOrder.status, "received");
  assert.deepEqual(completed.body.purchaseOrder.items.map((item) => item.qtyReceived), [3, 2]);
  const completedRetry = await receivePurchaseOrder(owner.token, orderId, completedInput).expect(200);
  assert.equal(completedRetry.body.idempotent, true);
  assert.equal(completedRetry.body.receipt.id, completed.body.receipt.id);
  assert.equal(
    await StockLevel.findOne({
      orgId: owner.orgId,
      locationId: location._id,
      productId: product.body.product.id,
      variantId: null,
    }).then((stock) => stock.quantity),
    5
  );
  assert.equal(await StockLog.countDocuments({ orgId: owner.orgId }), 3);
  await receivePurchaseOrder(owner.token, orderId, {
    idempotencyKey: randomUUID(),
    items: [{ itemId: firstItem.id, quantity: 1 }],
  }).expect(409);

  const receivedFilter = await request(app)
    .get("/api/purchase-orders?status=received")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(receivedFilter.body.pagination.total, 1);
  const partialFilter = await request(app)
    .get("/api/purchase-orders?status=partially_received")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(partialFilter.body.pagination.total, 0);
});

test("purchase order receiving serializes concurrent requests and rolls back failed receipts", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "business" } });
  const supplier = await postSupplier(owner.token).expect(201);
  const firstProduct = await postProduct(owner.token, { sku: "PO-RACE" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const raceOrder = await postPurchaseOrder(
    owner.token,
    purchaseOrderInput(supplier.body.supplier.id, String(location._id), firstProduct.body.product.id)
  ).expect(201);
  const raceOrderId = raceOrder.body.purchaseOrder.id;
  const raceItemId = raceOrder.body.purchaseOrder.items[0].id;
  await request(app)
    .post(`/api/purchase-orders/${raceOrderId}/send`)
    .set(authorized(owner.token))
    .expect(200);

  const concurrent = await Promise.all([
    receivePurchaseOrder(owner.token, raceOrderId, {
      idempotencyKey: randomUUID(),
      items: [{ itemId: raceItemId, quantity: 2 }],
    }),
    receivePurchaseOrder(owner.token, raceOrderId, {
      idempotencyKey: randomUUID(),
      items: [{ itemId: raceItemId, quantity: 2 }],
    }),
  ]);
  assert.deepEqual(concurrent.map((response) => response.status).sort(), [200, 409]);
  assert.equal(
    await StockLevel.findOne({
      orgId: owner.orgId,
      locationId: location._id,
      productId: firstProduct.body.product.id,
      variantId: null,
    }).then((stock) => stock.quantity),
    2
  );

  const rollbackFirst = await postProduct(owner.token, { sku: "PO-ROLLBACK-A" }).expect(201);
  const rollbackSecond = await postProduct(owner.token, { sku: "PO-ROLLBACK-B" }).expect(201);
  const rollbackOrder = await postPurchaseOrder(
    owner.token,
    purchaseOrderInput(
      supplier.body.supplier.id,
      String(location._id),
      rollbackFirst.body.product.id,
      {
        items: [
          { productId: rollbackFirst.body.product.id, qtyOrdered: 2, unitCost: 10 },
          { productId: rollbackSecond.body.product.id, qtyOrdered: 2, unitCost: 10 },
        ],
      }
    )
  ).expect(201);
  const rollbackOrderId = rollbackOrder.body.purchaseOrder.id;
  const rollbackItems = rollbackOrder.body.purchaseOrder.items;
  await request(app)
    .post(`/api/purchase-orders/${rollbackOrderId}/send`)
    .set(authorized(owner.token))
    .expect(200);
  await StockLevel.deleteOne({
    orgId: owner.orgId,
    locationId: location._id,
    productId: rollbackSecond.body.product.id,
    variantId: null,
  });

  await receivePurchaseOrder(owner.token, rollbackOrderId, {
    idempotencyKey: randomUUID(),
    items: rollbackItems.map((item) => ({ itemId: item.id, quantity: 1 })),
  }).expect(409);
  assert.equal(
    await StockLevel.findOne({
      orgId: owner.orgId,
      locationId: location._id,
      productId: rollbackFirst.body.product.id,
      variantId: null,
    }).then((stock) => stock.quantity),
    0
  );
  assert.equal(
    await StockLog.countDocuments({ orgId: owner.orgId, referenceNumber: rollbackOrder.body.purchaseOrder.poNumber }),
    0
  );
  assert.equal(
    await PurchaseOrderReceipt.countDocuments({ orgId: owner.orgId, purchaseOrderId: rollbackOrderId }),
    0
  );
  const rolledBackOrder = await PurchaseOrder.findById(rollbackOrderId).lean();
  assert.equal(rolledBackOrder.status, "sent");
  assert.deepEqual(rolledBackOrder.items.map((item) => item.qtyReceived), [0, 0]);
});

test("purchase order receiving enforces permissions, tenant scope, validation and legacy item IDs", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "business" } });
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, { sku: "PO-LEGACY" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const order = await postPurchaseOrder(
    owner.token,
    purchaseOrderInput(supplier.body.supplier.id, String(location._id), product.body.product.id)
  ).expect(201);
  const orderId = order.body.purchaseOrder.id;
  await request(app)
    .post(`/api/purchase-orders/${orderId}/send`)
    .set(authorized(owner.token))
    .expect(200);
  const legacyDocument = await PurchaseOrder.collection.findOne({
    _id: new mongoose.Types.ObjectId(orderId),
  });
  legacyDocument.items = legacyDocument.items.map(({ _id, ...item }) => item);
  await PurchaseOrder.collection.replaceOne(
    { _id: legacyDocument._id },
    legacyDocument
  );

  const detail = await request(app)
    .get(`/api/purchase-orders/${orderId}`)
    .set(authorized(owner.token))
    .expect(200);
  const legacyItemId = detail.body.purchaseOrder.items[0].id;
  const repeatedDetail = await request(app)
    .get(`/api/purchase-orders/${orderId}`)
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(repeatedDetail.body.purchaseOrder.items[0].id, legacyItemId);

  await assert.rejects(
    () => receivePurchaseOrderService(owner.orgId, owner.userId, orderId, {
      idempotencyKey: randomUUID(),
      items: [
        { itemId: "abcdefabcdefabcdefabcdef", quantity: 1 },
        { itemId: "ABCDEFABCDEFABCDEFABCDEF", quantity: 1 },
      ],
    }),
    (error) =>
      error.status === 400 &&
      error.code === "DUPLICATE_PURCHASE_ORDER_ITEM"
  );

  const staff = await createStaffMember(owner);
  await receivePurchaseOrder(staff.token, orderId, {
    idempotencyKey: randomUUID(),
    items: [{ itemId: legacyItemId, quantity: 1 }],
  }).expect(403);

  const legacyReceiptInput = {
    idempotencyKey: randomUUID(),
    items: [{ itemId: legacyItemId, quantity: 1 }],
  };
  const initialReceipt = await receivePurchaseOrder(
    owner.token,
    orderId,
    legacyReceiptInput
  ).expect(200);
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "free" } });
  const replayedReceipt = await receivePurchaseOrder(
    owner.token,
    orderId,
    legacyReceiptInput
  ).expect(200);
  assert.equal(replayedReceipt.body.idempotent, true);
  assert.equal(replayedReceipt.body.receipt.id, initialReceipt.body.receipt.id);
  await receivePurchaseOrder(owner.token, orderId, {
    idempotencyKey: randomUUID(),
    items: [{ itemId: legacyItemId, quantity: 1 }],
  }).expect(403);
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "business" } });

  const otherTenant = await createOtherOrganization(owner);
  await Organization.updateOne({ _id: otherTenant.id }, { $set: { plan: "pro" } });
  const foreignSupplier = await postSupplier(otherTenant.token).expect(201);
  const foreignProduct = await postProduct(otherTenant.token, { sku: "PO-LEGACY-FOREIGN" }).expect(201);
  const foreignLocation = await Location.findOne({ orgId: otherTenant.id });
  const foreignOrder = await postPurchaseOrder(
    otherTenant.token,
    purchaseOrderInput(
      foreignSupplier.body.supplier.id,
      String(foreignLocation._id),
      foreignProduct.body.product.id
    )
  ).expect(201);
  await receivePurchaseOrder(owner.token, foreignOrder.body.purchaseOrder.id, {
    idempotencyKey: randomUUID(),
    items: [{ itemId: foreignOrder.body.purchaseOrder.items[0].id, quantity: 1 }],
  }).expect(404);

  await receivePurchaseOrder(owner.token, orderId, {
    idempotencyKey: randomUUID(),
    items: [
      { itemId: legacyItemId, quantity: 1 },
      { itemId: legacyItemId, quantity: 1 },
    ],
  }).expect(400);
  await receivePurchaseOrder(owner.token, orderId, {
    idempotencyKey: randomUUID(),
    items: [{ itemId: legacyItemId, quantity: Number.MAX_SAFE_INTEGER + 1 }],
  }).expect(400);
  await receivePurchaseOrder(owner.token, orderId, {
    idempotencyKey: randomUUID(),
    items: [{ itemId: legacyItemId, quantity: 0 }],
  }).expect(400);

  const received = await receivePurchaseOrder(owner.token, orderId, {
    idempotencyKey: randomUUID(),
    items: [{ itemId: legacyItemId, quantity: 1 }],
  }).expect(200);
  assert.equal(received.body.purchaseOrder.status, "partially_received");
  assert.equal(received.body.purchaseOrder.items[0].id, legacyItemId);
  const storedAfterReceipt = await PurchaseOrder.collection.findOne({
    _id: new mongoose.Types.ObjectId(orderId),
  });
  assert.equal(String(storedAfterReceipt.items[0]._id), legacyItemId);
});

test("partially received purchase orders remain protected from archival and cancellation", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "pro" } });
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, { sku: "PO-PARTIAL-PROTECTION" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const order = await postPurchaseOrder(
    owner.token,
    purchaseOrderInput(supplier.body.supplier.id, String(location._id), product.body.product.id)
  ).expect(201);
  await request(app)
    .post(`/api/purchase-orders/${order.body.purchaseOrder.id}/send`)
    .set(authorized(owner.token))
    .expect(200);
  await receivePurchaseOrder(owner.token, order.body.purchaseOrder.id, {
    idempotencyKey: randomUUID(),
    items: [{ itemId: order.body.purchaseOrder.items[0].id, quantity: 1 }],
  }).expect(200);

  await request(app)
    .post(`/api/purchase-orders/${order.body.purchaseOrder.id}/cancel`)
    .set(authorized(owner.token))
    .expect(409);
  await request(app)
    .delete(`/api/suppliers/${supplier.body.supplier.id}`)
    .set(authorized(owner.token))
    .expect(409);
  await request(app)
    .delete(`/api/products/${product.body.product.id}`)
    .set(authorized(owner.token))
    .expect(409);
  await request(app)
    .patch(`/api/locations/${location._id}`)
    .set(authorized(owner.token))
    .send({ isActive: false })
    .expect(409);
});

test("purchase orders are Free-plan view-only and staff cannot write or view costs", async () => {
  const owner = await registerOwner();
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, { sku: "PO-ROLE" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const input = purchaseOrderInput(
    supplier.body.supplier.id,
    String(location._id),
    product.body.product.id
  );

  await request(app)
    .get("/api/purchase-orders")
    .set(authorized(owner.token))
    .expect(200);
  await postPurchaseOrder(owner.token, input).expect(403);

  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "pro" } });
  const created = await postPurchaseOrder(owner.token, input).expect(201);
  const manager = await createStaffMember(owner, "manager");
  await postPurchaseOrder(manager.token, input).expect(201);
  const staff = await createStaffMember(owner);
  const staffList = await request(app)
    .get("/api/purchase-orders")
    .set(authorized(staff.token))
    .expect(200);
  assert.ok(staffList.body.purchaseOrders.length >= 2);
  assert.ok(staffList.body.purchaseOrders.every((staffOrder) => {
    return staffOrder.items[0].unitCost === undefined && staffOrder.totalCost === undefined;
  }));
  const staffDetail = await request(app)
    .get(`/api/purchase-orders/${created.body.purchaseOrder.id}`)
    .set(authorized(staff.token))
    .expect(200);
  assert.equal(staffDetail.body.purchaseOrder.items[0].unitCost, undefined);
  assert.equal(staffDetail.body.purchaseOrder.totalCost, undefined);

  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "free" } });
  await request(app)
    .get(`/api/purchase-orders/${created.body.purchaseOrder.id}`)
    .set(authorized(owner.token))
    .expect(200);
  await request(app)
    .patch(`/api/purchase-orders/${created.body.purchaseOrder.id}`)
    .set(authorized(owner.token))
    .send({ items: [{ productId: product.body.product.id, qtyOrdered: 2, unitCost: 1 }] })
    .expect(403);
  await request(app)
    .post(`/api/purchase-orders/${created.body.purchaseOrder.id}/send`)
    .set(authorized(owner.token))
    .expect(403);
  await request(app)
    .post(`/api/purchase-orders/${created.body.purchaseOrder.id}/cancel`)
    .set(authorized(owner.token))
    .expect(403);

  await postPurchaseOrder(staff.token, input).expect(403);
  await request(app)
    .patch(`/api/purchase-orders/${created.body.purchaseOrder.id}`)
    .set(authorized(staff.token))
    .send({ items: [{ productId: product.body.product.id, qtyOrdered: 2, unitCost: 1 }] })
    .expect(403);
  await request(app)
    .post(`/api/purchase-orders/${created.body.purchaseOrder.id}/send`)
    .set(authorized(staff.token))
    .expect(403);
  await request(app)
    .post(`/api/purchase-orders/${created.body.purchaseOrder.id}/cancel`)
    .set(authorized(staff.token))
    .expect(403);
});

test("purchase order references, variants and strict validation are tenant-scoped", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "business" } });
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, { sku: "PO-REFERENCE" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const validInput = purchaseOrderInput(
    supplier.body.supplier.id,
    String(location._id),
    product.body.product.id
  );

  await postPurchaseOrder(owner.token, { ...validInput, status: "sent" }).expect(400);
  await postPurchaseOrder(owner.token, {
    ...validInput,
    items: [{ ...validInput.items[0], qtyReceived: 1 }],
  }).expect(400);
  await postPurchaseOrder(owner.token, {
    ...validInput,
    items: [{ ...validInput.items[0], unitCost: 1.5 }],
  }).expect(400);
  await postPurchaseOrder(owner.token, {
    ...validInput,
    items: [{ ...validInput.items[0], qtyOrdered: 0 }],
  }).expect(400);
  await request(app)
    .get("/api/purchase-orders?status=in_transit")
    .set(authorized(owner.token))
    .expect(400);

  const otherTenant = await createOtherOrganization(owner);
  const foreignSupplier = await postSupplier(otherTenant.token).expect(201);
  const foreignProduct = await postProduct(otherTenant.token, { sku: "PO-FOREIGN" }).expect(201);
  const foreignLocation = await Location.findOne({ orgId: otherTenant.id });
  await postPurchaseOrder(owner.token, {
    ...validInput,
    supplierId: foreignSupplier.body.supplier.id,
  }).expect(404);
  await postPurchaseOrder(owner.token, {
    ...validInput,
    locationId: String(foreignLocation._id),
  }).expect(404);
  await postPurchaseOrder(owner.token, {
    ...validInput,
    items: [{ ...validInput.items[0], productId: foreignProduct.body.product.id }],
  }).expect(404);

  const variantProduct = await postProduct(owner.token, {
    sku: "PO-VARIANT-A",
    hasVariants: true,
  }).expect(201);
  const otherVariantProduct = await postProduct(owner.token, {
    sku: "PO-VARIANT-B",
    hasVariants: true,
  }).expect(201);
  const variant = await request(app)
    .post(`/api/products/${variantProduct.body.product.id}/variants`)
    .set(authorized(owner.token))
    .send({ sku: "PO-VARIANT-A1", attributes: { size: "M" } })
    .expect(201);
  await postPurchaseOrder(owner.token, {
    ...validInput,
    items: [{
      productId: otherVariantProduct.body.product.id,
      variantId: variant.body.variant.id,
      qtyOrdered: 1,
      unitCost: 1,
    }],
  }).expect(404);
  await postPurchaseOrder(owner.token, {
    ...validInput,
    items: [{ productId: variantProduct.body.product.id, qtyOrdered: 1, unitCost: 1 }],
  }).expect(400);

  const archivedSupplier = await postSupplier(owner.token, { name: "PO archived supplier" }).expect(201);
  await request(app)
    .delete(`/api/suppliers/${archivedSupplier.body.supplier.id}`)
    .set(authorized(owner.token))
    .expect(200);
  await postPurchaseOrder(owner.token, {
    ...validInput,
    supplierId: archivedSupplier.body.supplier.id,
  }).expect(404);

  const inactiveLocation = await request(app)
    .post("/api/locations")
    .set(authorized(owner.token))
    .send({ name: "PO inactive location" })
    .expect(201);
  await request(app)
    .patch(`/api/locations/${inactiveLocation.body.location.id}`)
    .set(authorized(owner.token))
    .send({ isActive: false })
    .expect(200);
  await postPurchaseOrder(owner.token, {
    ...validInput,
    locationId: inactiveLocation.body.location.id,
  }).expect(404);

  const archivedProduct = await postProduct(owner.token, { sku: "PO-ARCHIVED" }).expect(201);
  await request(app)
    .delete(`/api/products/${archivedProduct.body.product.id}`)
    .set(authorized(owner.token))
    .expect(200);
  await postPurchaseOrder(owner.token, {
    ...validInput,
    items: [{ ...validInput.items[0], productId: archivedProduct.body.product.id }],
  }).expect(404);

  await request(app)
    .delete(`/api/products/${variantProduct.body.product.id}/variants/${variant.body.variant.id}`)
    .set(authorized(owner.token))
    .expect(200);
  await postPurchaseOrder(owner.token, {
    ...validInput,
    items: [{
      productId: variantProduct.body.product.id,
      variantId: variant.body.variant.id,
      qtyOrdered: 1,
      unitCost: 1,
    }],
  }).expect(404);

  await Organization.updateOne({ _id: otherTenant.id }, { $set: { plan: "pro" } });
  const foreignOrder = await postPurchaseOrder(
    otherTenant.token,
    purchaseOrderInput(
      foreignSupplier.body.supplier.id,
      String(foreignLocation._id),
      foreignProduct.body.product.id
    )
  ).expect(201);
  await postPurchaseOrder(owner.token, validInput).expect(201);
  const tenantList = await request(app)
    .get("/api/purchase-orders")
    .set(authorized(owner.token))
    .expect(200);
  assert.equal(tenantList.body.pagination.total, 1);
  await request(app)
    .get(`/api/purchase-orders/${foreignOrder.body.purchaseOrder.id}`)
    .set(authorized(owner.token))
    .expect(404);
  assert.equal(
    foreignOrder.body.purchaseOrder.poNumber,
    tenantList.body.purchaseOrders[0].poNumber
  );
});

test("purchase order numbering is atomic per organization and totals stay safe paise integers", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "business" } });
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, { sku: "PO-CONCURRENT" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const input = purchaseOrderInput(
    supplier.body.supplier.id,
    String(location._id),
    product.body.product.id
  );

  const responses = await Promise.all(
    Array.from({ length: 8 }, () => postPurchaseOrder(owner.token, input))
  );
  assert.deepEqual(responses.map((response) => response.status), Array(8).fill(201));
  const numbers = responses.map((response) => response.body.purchaseOrder.poNumber).sort();
  const year = new Date().getUTCFullYear();
  assert.deepEqual(numbers, Array.from(
    { length: 8 },
    (_, index) => `PO-${year}-${String(index + 1).padStart(4, "0")}`
  ));
  assert.ok(responses.every((response) => response.body.purchaseOrder.totalCost === 597));
  assert.equal(
    await Counter.findOne({ orgId: owner.orgId, year }).then((counter) => counter.sequence),
    8
  );

  const overflow = await postPurchaseOrder(owner.token, {
    ...input,
    items: [{
      productId: product.body.product.id,
      qtyOrdered: Number.MAX_SAFE_INTEGER,
      unitCost: 2,
    }],
  }).expect(400);
  assert.equal(overflow.body.error.code, "PURCHASE_ORDER_TOTAL_TOO_LARGE");
  assert.equal(await PurchaseOrder.countDocuments({ orgId: owner.orgId }), 8);
  assert.equal(
    await Counter.findOne({ orgId: owner.orgId, year }).then((counter) => counter.sequence),
    8
  );
});

test("purchase order creation replays identical requests and rejects key reuse with a changed payload", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "pro" } });
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, { sku: "PO-IDEMPOTENT" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const idempotencyKey = randomUUID();
  const input = purchaseOrderInput(
    supplier.body.supplier.id,
    String(location._id),
    product.body.product.id,
    { idempotencyKey }
  );

  const first = await postPurchaseOrder(owner.token, input).expect(201);
  const retry = await postPurchaseOrder(owner.token, {
    ...input,
    items: [{
      unitCost: 199,
      qtyOrdered: 3,
      variantId: null,
      productId: product.body.product.id,
    }],
  }).expect(201);
  assert.equal(retry.body.purchaseOrder.id, first.body.purchaseOrder.id);
  assert.equal(retry.body.purchaseOrder.poNumber, first.body.purchaseOrder.poNumber);
  assert.equal(retry.body.purchaseOrder.idempotencyKey, undefined);
  assert.equal(retry.body.purchaseOrder.requestHash, undefined);
  assert.equal(await PurchaseOrder.countDocuments({ orgId: owner.orgId }), 1);

  const conflict = await postPurchaseOrder(owner.token, {
    ...input,
    items: [{ ...input.items[0], qtyOrdered: 4 }],
  }).expect(409);
  assert.equal(conflict.body.error.code, "IDEMPOTENCY_KEY_REUSED");
  assert.equal(
    await Counter.findOne({ orgId: owner.orgId, year: new Date().getUTCFullYear() })
      .then((counter) => counter.sequence),
    1
  );
});

test("concurrent purchase order create retries produce one numbered order", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "business" } });
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, { sku: "PO-IDEMPOTENT-CONCURRENT" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const input = purchaseOrderInput(
    supplier.body.supplier.id,
    String(location._id),
    product.body.product.id,
    { idempotencyKey: randomUUID() }
  );

  const responses = await Promise.all([
    postPurchaseOrder(owner.token, input),
    postPurchaseOrder(owner.token, input),
  ]);
  assert.deepEqual(responses.map((response) => response.status), [201, 201]);
  assert.equal(
    responses[0].body.purchaseOrder.id,
    responses[1].body.purchaseOrder.id
  );
  assert.equal(await PurchaseOrder.countDocuments({ orgId: owner.orgId }), 1);
  assert.equal(
    await Counter.findOne({ orgId: owner.orgId, year: new Date().getUTCFullYear() })
      .then((counter) => counter.sequence),
    1
  );
});

test("purchase order create idempotency is tenant-scoped and preserves role and plan restrictions", async () => {
  const owner = await registerOwner();
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, { sku: "PO-IDEMPOTENT-TENANT-A" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const idempotencyKey = randomUUID();
  const input = purchaseOrderInput(
    supplier.body.supplier.id,
    String(location._id),
    product.body.product.id,
    { idempotencyKey }
  );

  await request(app)
    .post("/api/purchase-orders")
    .set(authorized(owner.token))
    .send({
      supplierId: input.supplierId,
      locationId: input.locationId,
      items: input.items,
    })
    .expect(400);

  await postPurchaseOrder(owner.token, input).expect(403);
  assert.equal(await PurchaseOrder.countDocuments({ orgId: owner.orgId }), 0);

  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "pro" } });
  const created = await postPurchaseOrder(owner.token, input).expect(201);
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "free" } });
  const replayAfterDowngrade = await postPurchaseOrder(owner.token, input).expect(201);
  assert.equal(
    replayAfterDowngrade.body.purchaseOrder.id,
    created.body.purchaseOrder.id
  );
  await postPurchaseOrder(owner.token, {
    ...input,
    idempotencyKey: randomUUID(),
  }).expect(403);
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "pro" } });
  const staff = await createStaffMember(owner);
  await postPurchaseOrder(staff.token, {
    ...input,
    idempotencyKey: randomUUID(),
  }).expect(403);
  assert.equal(await PurchaseOrder.countDocuments({ orgId: owner.orgId }), 1);

  const otherTenant = await createOtherOrganization(owner);
  await Organization.updateOne({ _id: otherTenant.id }, { $set: { plan: "pro" } });
  const otherSupplier = await postSupplier(otherTenant.token).expect(201);
  const otherProduct = await postProduct(otherTenant.token, {
    sku: "PO-IDEMPOTENT-TENANT-B",
  }).expect(201);
  const otherLocation = await Location.findOne({ orgId: otherTenant.id });
  const otherInput = purchaseOrderInput(
    otherSupplier.body.supplier.id,
    String(otherLocation._id),
    otherProduct.body.product.id,
    { idempotencyKey }
  );
  const otherCreated = await postPurchaseOrder(otherTenant.token, otherInput).expect(201);
  assert.notEqual(otherCreated.body.purchaseOrder.id, created.body.purchaseOrder.id);
  assert.equal(
    (await postPurchaseOrder(otherTenant.token, otherInput).expect(201))
      .body.purchaseOrder.id,
    otherCreated.body.purchaseOrder.id
  );
  assert.equal(await PurchaseOrder.countDocuments({ orgId: owner.orgId }), 1);
  assert.equal(await PurchaseOrder.countDocuments({ orgId: otherTenant.id }), 1);
});

test("purchase order creation idempotency index remains compatible with legacy orders", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "pro" } });
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, { sku: "PO-LEGACY-IDEMPOTENCY" }).expect(201);
  const location = await Location.findOne({ orgId: owner.orgId });
  const year = new Date().getUTCFullYear();

  const legacy = await PurchaseOrder.create({
    orgId: owner.orgId,
    poNumber: `PO-${year}-0001`,
    supplierId: supplier.body.supplier.id,
    locationId: location._id,
    status: "draft",
    items: [{ productId: product.body.product.id, qtyOrdered: 3, qtyReceived: 0, unitCost: 199 }],
    totalCost: 597,
  });
  await Counter.create({ orgId: owner.orgId, year, sequence: 1 });
  assert.equal(legacy.idempotencyKey, undefined);

  const created = await postPurchaseOrder(
    owner.token,
    purchaseOrderInput(
      supplier.body.supplier.id,
      String(location._id),
      product.body.product.id,
      { idempotencyKey: randomUUID() }
    )
  ).expect(201);
  assert.equal(created.body.purchaseOrder.poNumber, `PO-${year}-0002`);
  assert.equal(await PurchaseOrder.countDocuments({ orgId: owner.orgId }), 2);
});

test("open purchase orders protect referenced suppliers, products, variants and locations", async () => {
  const owner = await registerOwner();
  await Organization.updateOne({ _id: owner.orgId }, { $set: { plan: "business" } });
  const supplier = await postSupplier(owner.token).expect(201);
  const product = await postProduct(owner.token, {
    sku: "PO-PROTECTED",
    hasVariants: true,
  }).expect(201);
  const variant = await request(app)
    .post(`/api/products/${product.body.product.id}/variants`)
    .set(authorized(owner.token))
    .send({ sku: "PO-PROTECTED-V1", attributes: { size: "S" } })
    .expect(201);
  const location = await request(app)
    .post("/api/locations")
    .set(authorized(owner.token))
    .send({ name: "PO protected warehouse" })
    .expect(201);

  const created = await postPurchaseOrder(
    owner.token,
    purchaseOrderInput(
      supplier.body.supplier.id,
      location.body.location.id,
      product.body.product.id,
      {
        items: [{
          productId: product.body.product.id,
          variantId: variant.body.variant.id,
          qtyOrdered: 2,
          unitCost: 100,
        }],
      }
    )
  ).expect(201);
  const orderId = created.body.purchaseOrder.id;

  await request(app)
    .delete(`/api/suppliers/${supplier.body.supplier.id}`)
    .set(authorized(owner.token))
    .expect(409);
  await request(app)
    .delete(`/api/products/${product.body.product.id}`)
    .set(authorized(owner.token))
    .expect(409);
  await request(app)
    .delete(`/api/products/${product.body.product.id}/variants/${variant.body.variant.id}`)
    .set(authorized(owner.token))
    .expect(409);
  await request(app)
    .patch(`/api/locations/${location.body.location.id}`)
    .set(authorized(owner.token))
    .send({ isActive: false })
    .expect(409);
  await request(app)
    .patch(`/api/products/${product.body.product.id}`)
    .set(authorized(owner.token))
    .send({ hasVariants: false })
    .expect(409);

  await request(app)
    .post(`/api/purchase-orders/${orderId}/cancel`)
    .set(authorized(owner.token))
    .expect(200);
  await request(app)
    .delete(`/api/products/${product.body.product.id}/variants/${variant.body.variant.id}`)
    .set(authorized(owner.token))
    .expect(200);
  await request(app)
    .delete(`/api/products/${product.body.product.id}`)
    .set(authorized(owner.token))
    .expect(200);
  await request(app)
    .delete(`/api/suppliers/${supplier.body.supplier.id}`)
    .set(authorized(owner.token))
    .expect(200);
  await request(app)
    .patch(`/api/locations/${location.body.location.id}`)
    .set(authorized(owner.token))
    .send({ isActive: false })
    .expect(200);
});
