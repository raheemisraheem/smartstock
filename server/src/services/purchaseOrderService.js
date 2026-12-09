import Counter from "../models/Counter.js";
import Location from "../models/Location.js";
import Organization from "../models/Organization.js";
import Product from "../models/Product.js";
import ProductVariant from "../models/ProductVariant.js";
import PurchaseOrder from "../models/PurchaseOrder.js";
import Supplier from "../models/Supplier.js";
import { getInventoryLimits } from "../config/inventoryPlans.js";
import { AppError } from "../utils/AppError.js";
import { lockOrganization, toObjectId, withTransaction } from "./inventoryCommon.js";

const activeOrderStatuses = ["draft", "sent"];

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function notFound() {
  return new AppError(404, "NOT_FOUND", "Purchase order not found");
}

function assertPlanCanWrite(organization) {
  if (!getInventoryLimits(organization.plan).purchaseOrders) {
    throw new AppError(
      403,
      "PLAN_FEATURE_RESTRICTED",
      "Purchase orders are available on Pro and Business plans",
      { resource: "purchaseOrders" }
    );
  }
}

function serializePurchaseOrder(purchaseOrder, canViewCosts) {
  const { _id, supplierId, locationId, items, ...fields } = purchaseOrder;
  delete fields.orgId;
  delete fields.__v;
  const serialized = {
    id: String(_id),
    ...fields,
    supplierId: String(supplierId),
    locationId: String(locationId),
    items: items.map((item) => ({
      ...item,
      productId: String(item.productId),
      variantId: item.variantId ? String(item.variantId) : null,
    })),
  };
  if (!canViewCosts) {
    delete serialized.totalCost;
    serialized.items = serialized.items.map(({ unitCost, ...item }) => item);
  }
  return serialized;
}

function calculateTotal(items) {
  const total = items.reduce(
    (sum, item) => sum + BigInt(item.qtyOrdered) * BigInt(item.unitCost),
    0n
  );
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new AppError(
      400,
      "PURCHASE_ORDER_TOTAL_TOO_LARGE",
      "Purchase order total exceeds the supported integer range"
    );
  }
  return Number(total);
}

async function validateReferences(orgId, supplierId, locationId, items, session) {
  const tenantId = toObjectId(orgId);
  const supplier = await Supplier.findOne({
    _id: toObjectId(supplierId),
    orgId: tenantId,
    isActive: true,
  }).session(session);
  if (!supplier) throw new AppError(404, "NOT_FOUND", "Supplier not found");

  const location = await Location.findOne({
    _id: toObjectId(locationId),
    orgId: tenantId,
    isActive: true,
  }).session(session);
  if (!location) throw new AppError(404, "NOT_FOUND", "Location not found");

  const productIds = [...new Set(items.map((item) => item.productId))].map(toObjectId);
  const products = await Product.find({
    _id: { $in: productIds },
    orgId: tenantId,
    isActive: true,
    deletedAt: null,
  }).session(session).lean();
  const productById = new Map(products.map((product) => [String(product._id), product]));

  const variantIds = [...new Set(
    items.map((item) => item.variantId).filter(Boolean)
  )].map(toObjectId);
  const variants = variantIds.length
    ? await ProductVariant.find({
        _id: { $in: variantIds },
        orgId: tenantId,
        isActive: true,
      }).session(session).lean()
    : [];
  const variantById = new Map(variants.map((variant) => [String(variant._id), variant]));

  for (const item of items) {
    const product = productById.get(item.productId);
    if (!product) throw new AppError(404, "NOT_FOUND", "Product not found");

    if (product.hasVariants && !item.variantId) {
      throw new AppError(400, "VARIANT_REQUIRED", "Select an active variant for this product");
    }
    if (!product.hasVariants && item.variantId) {
      throw new AppError(400, "VARIANT_NOT_ALLOWED", "This product does not have variants");
    }
    if (item.variantId) {
      const variant = variantById.get(item.variantId);
      if (!variant || String(variant.productId) !== String(product._id)) {
        throw new AppError(404, "NOT_FOUND", "Product variant not found");
      }
    }
  }
}

function normalizeItems(items) {
  return items.map((item) => ({
    productId: toObjectId(item.productId),
    variantId: toObjectId(item.variantId),
    qtyOrdered: item.qtyOrdered,
    qtyReceived: 0,
    unitCost: item.unitCost,
  }));
}

export async function listPurchaseOrders(orgId, query, canViewCosts) {
  const filter = { orgId: toObjectId(orgId) };
  if (query.status) filter.status = query.status;
  if (query.search) {
    const search = new RegExp(escapeRegex(query.search), "i");
    const matchingSuppliers = await Supplier.find({
      orgId: filter.orgId,
      name: search,
    }).select("_id").lean();
    filter.$or = [
      { poNumber: search },
      { supplierId: { $in: matchingSuppliers.map((supplier) => supplier._id) } },
    ];
  }

  const [purchaseOrders, total] = await Promise.all([
    PurchaseOrder.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    PurchaseOrder.countDocuments(filter),
  ]);
  return {
    purchaseOrders: purchaseOrders.map((purchaseOrder) =>
      serializePurchaseOrder(purchaseOrder, canViewCosts)
    ),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

export async function getPurchaseOrder(orgId, purchaseOrderId, canViewCosts) {
  const purchaseOrder = await PurchaseOrder.findOne({
    _id: toObjectId(purchaseOrderId),
    orgId: toObjectId(orgId),
  }).lean();
  if (!purchaseOrder) throw notFound();
  return { purchaseOrder: serializePurchaseOrder(purchaseOrder, canViewCosts) };
}

export async function createPurchaseOrder(orgId, input, canViewCosts) {
  let purchaseOrderId;
  await withTransaction(async (session) => {
    const organization = await lockOrganization(orgId, session);
    assertPlanCanWrite(organization);
    const items = normalizeItems(input.items);
    await validateReferences(
      orgId,
      input.supplierId,
      input.locationId,
      input.items,
      session
    );

    const year = new Date().getUTCFullYear();
    const counter = await Counter.findOneAndUpdate(
      { orgId: toObjectId(orgId), year },
      { $inc: { sequence: 1 } },
      {
        upsert: true,
        new: true,
        session,
        setDefaultsOnInsert: false,
      }
    );
    if (!Number.isSafeInteger(counter.sequence)) {
      throw new AppError(409, "PURCHASE_ORDER_SEQUENCE_EXHAUSTED", "Purchase order numbering is exhausted");
    }

    const [purchaseOrder] = await PurchaseOrder.create(
      [{
        orgId: toObjectId(orgId),
        poNumber: `PO-${year}-${String(counter.sequence).padStart(4, "0")}`,
        supplierId: toObjectId(input.supplierId),
        locationId: toObjectId(input.locationId),
        status: "draft",
        items,
        totalCost: calculateTotal(input.items),
      }],
      { session }
    );
    purchaseOrderId = purchaseOrder._id;
  });
  return getPurchaseOrder(orgId, purchaseOrderId, canViewCosts);
}

export async function updateDraftPurchaseOrder(
  orgId,
  purchaseOrderId,
  input,
  canViewCosts
) {
  await withTransaction(async (session) => {
    const organization = await lockOrganization(orgId, session);
    assertPlanCanWrite(organization);
    const purchaseOrder = await PurchaseOrder.findOne({
      _id: toObjectId(purchaseOrderId),
      orgId: toObjectId(orgId),
    }).session(session);
    if (!purchaseOrder) throw notFound();
    if (purchaseOrder.status !== "draft") {
      throw new AppError(409, "INVALID_PURCHASE_ORDER_TRANSITION", "Only draft purchase orders can be edited");
    }

    const supplierId = input.supplierId ?? String(purchaseOrder.supplierId);
    const locationId = input.locationId ?? String(purchaseOrder.locationId);
    const sourceItems = input.items ?? purchaseOrder.items.map((item) => ({
      productId: String(item.productId),
      variantId: item.variantId ? String(item.variantId) : null,
      qtyOrdered: item.qtyOrdered,
      unitCost: item.unitCost,
    }));
    await validateReferences(orgId, supplierId, locationId, sourceItems, session);

    purchaseOrder.supplierId = toObjectId(supplierId);
    purchaseOrder.locationId = toObjectId(locationId);
    if (input.items) purchaseOrder.items = normalizeItems(input.items);
    purchaseOrder.totalCost = calculateTotal(sourceItems);
    await purchaseOrder.save({ session });
  });
  return getPurchaseOrder(orgId, purchaseOrderId, canViewCosts);
}

export async function markPurchaseOrderSent(orgId, purchaseOrderId, canViewCosts) {
  await withTransaction(async (session) => {
    const organization = await lockOrganization(orgId, session);
    assertPlanCanWrite(organization);
    const purchaseOrder = await PurchaseOrder.findOne({
      _id: toObjectId(purchaseOrderId),
      orgId: toObjectId(orgId),
    }).session(session);
    if (!purchaseOrder) throw notFound();
    if (purchaseOrder.status !== "draft") {
      throw new AppError(409, "INVALID_PURCHASE_ORDER_TRANSITION", "Only draft purchase orders can be sent");
    }

    await validateReferences(
      orgId,
      String(purchaseOrder.supplierId),
      String(purchaseOrder.locationId),
      purchaseOrder.items.map((item) => ({
        productId: String(item.productId),
        variantId: item.variantId ? String(item.variantId) : null,
      })),
      session
    );
    purchaseOrder.status = "sent";
    purchaseOrder.sentAt = new Date();
    await purchaseOrder.save({ session });
  });
  return getPurchaseOrder(orgId, purchaseOrderId, canViewCosts);
}

export async function cancelPurchaseOrder(orgId, purchaseOrderId, canViewCosts) {
  await withTransaction(async (session) => {
    const organization = await lockOrganization(orgId, session);
    assertPlanCanWrite(organization);
    const purchaseOrder = await PurchaseOrder.findOne({
      _id: toObjectId(purchaseOrderId),
      orgId: toObjectId(orgId),
    }).session(session);
    if (!purchaseOrder) throw notFound();
    if (!activeOrderStatuses.includes(purchaseOrder.status)) {
      throw new AppError(409, "INVALID_PURCHASE_ORDER_TRANSITION", "This purchase order is already cancelled");
    }

    purchaseOrder.status = "cancelled";
    purchaseOrder.cancelledAt = new Date();
    await purchaseOrder.save({ session });
  });
  return getPurchaseOrder(orgId, purchaseOrderId, canViewCosts);
}
