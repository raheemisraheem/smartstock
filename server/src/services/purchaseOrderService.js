import { createHash } from "node:crypto";
import Counter from "../models/Counter.js";
import Location from "../models/Location.js";
import Organization from "../models/Organization.js";
import Product from "../models/Product.js";
import ProductVariant from "../models/ProductVariant.js";
import PurchaseOrder from "../models/PurchaseOrder.js";
import PurchaseOrderReceipt from "../models/PurchaseOrderReceipt.js";
import StockLevel from "../models/StockLevel.js";
import StockLog from "../models/StockLog.js";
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
  delete fields.idempotencyKey;
  delete fields.requestHash;
  const serialized = {
    id: String(_id),
    ...fields,
    supplierId: String(supplierId),
    locationId: String(locationId),
    items: items.map((item, index) => {
      const { _id: itemMongoId, ...itemFields } = item;
      return {
        ...itemFields,
        id: String(itemMongoId || legacyPurchaseOrderItemId(_id, index)),
        productId: String(item.productId),
        variantId: item.variantId ? String(item.variantId) : null,
      };
    }),
  };
  if (!canViewCosts) {
    delete serialized.totalCost;
    serialized.items = serialized.items.map(({ unitCost, ...item }) => item);
  }
  return serialized;
}

function legacyPurchaseOrderItemId(purchaseOrderId, index) {
  const digest = createHash("sha256")
    .update(`${purchaseOrderId}:${index}`)
    .digest("hex")
    .slice(0, 24);
  return toObjectId(digest);
}

function receiptRequestHash(purchaseOrderId, items) {
  const payload = {
    purchaseOrderId: String(purchaseOrderId),
    items: [...items]
      .map(({ itemId, quantity }) => ({ itemId: itemId.toLowerCase(), quantity }))
      .sort((left, right) => left.itemId.localeCompare(right.itemId)),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function assertSameReceiptRequest(receipt, requestHash) {
  if (receipt.requestHash !== requestHash) {
    throw new AppError(
      409,
      "IDEMPOTENCY_KEY_REUSED",
      "This idempotency key was already used for a different purchase order receipt"
    );
  }
}

function purchaseOrderRequestHash(input) {
  const payload = {
    supplierId: String(input.supplierId).toLowerCase(),
    locationId: String(input.locationId).toLowerCase(),
    items: input.items.map((item) => ({
      productId: String(item.productId).toLowerCase(),
      variantId: item.variantId ? String(item.variantId).toLowerCase() : null,
      qtyOrdered: item.qtyOrdered,
      unitCost: item.unitCost,
    })),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function assertSamePurchaseOrderRequest(purchaseOrder, requestHash) {
  if (purchaseOrder.requestHash !== requestHash) {
    throw new AppError(
      409,
      "IDEMPOTENCY_KEY_REUSED",
      "This idempotency key was already used for a different purchase order"
    );
  }
}

function assertUniqueReceiptItemIds(items) {
  const itemIds = new Set();
  for (const { itemId } of items) {
    const normalizedId = itemId.toLowerCase();
    if (itemIds.has(normalizedId)) {
      throw new AppError(
        400,
        "DUPLICATE_PURCHASE_ORDER_ITEM",
        "Each purchase order item may be received only once per request"
      );
    }
    itemIds.add(normalizedId);
  }
}

function serializeReceipt(receipt) {
  return {
    id: String(receipt._id),
    purchaseOrderId: String(receipt.purchaseOrderId),
    items: receipt.items.map((item) => ({
      itemId: String(item.itemId),
      productId: String(item.productId),
      variantId: item.variantId ? String(item.variantId) : null,
      quantity: item.quantity,
    })),
    performedBy: String(receipt.performedBy),
    createdAt: receipt.createdAt,
  };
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
  const tenantId = toObjectId(orgId);
  const idempotencyKey = input.idempotencyKey.toLowerCase();
  const requestHash = purchaseOrderRequestHash(input);
  const idempotencyFilter = { orgId: tenantId, idempotencyKey };
  let purchaseOrderId;
  try {
    await withTransaction(async (session) => {
      let existing = await PurchaseOrder.findOne(idempotencyFilter)
        .select("_id requestHash")
        .session(session);
      if (existing) {
        assertSamePurchaseOrderRequest(existing, requestHash);
        purchaseOrderId = existing._id;
        return;
      }

      const organization = await lockOrganization(tenantId, session);
      assertPlanCanWrite(organization);
      existing = await PurchaseOrder.findOne(idempotencyFilter)
        .select("_id requestHash")
        .session(session);
      if (existing) {
        assertSamePurchaseOrderRequest(existing, requestHash);
        purchaseOrderId = existing._id;
        return;
      }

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
        { orgId: tenantId, year },
        { $inc: { sequence: 1 } },
        {
          upsert: true,
          returnDocument: "after",
          session,
          setDefaultsOnInsert: false,
        }
      );
      if (!Number.isSafeInteger(counter.sequence)) {
        throw new AppError(409, "PURCHASE_ORDER_SEQUENCE_EXHAUSTED", "Purchase order numbering is exhausted");
      }

      const [purchaseOrder] = await PurchaseOrder.create(
        [{
          orgId: tenantId,
          idempotencyKey,
          requestHash,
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
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const existing = await PurchaseOrder.findOne(idempotencyFilter)
      .select("_id requestHash")
      .lean();
    if (!existing) throw error;
    assertSamePurchaseOrderRequest(existing, requestHash);
    purchaseOrderId = existing._id;
  }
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
    if (
      !activeOrderStatuses.includes(purchaseOrder.status) ||
      purchaseOrder.items.some((item) => item.qtyReceived > 0)
    ) {
      throw new AppError(
        409,
        "INVALID_PURCHASE_ORDER_TRANSITION",
        "Only unreceived draft or sent purchase orders can be cancelled"
      );
    }

    purchaseOrder.status = "cancelled";
    purchaseOrder.cancelledAt = new Date();
    await purchaseOrder.save({ session });
  });
  return getPurchaseOrder(orgId, purchaseOrderId, canViewCosts);
}

export async function receivePurchaseOrder(orgId, userId, purchaseOrderId, input) {
  assertUniqueReceiptItemIds(input.items);
  const tenantId = toObjectId(orgId);
  const orderId = toObjectId(purchaseOrderId);
  const actorId = toObjectId(userId);
  const requestHash = receiptRequestHash(orderId, input.items);
  let outcome;

  await withTransaction(async (session) => {
    const idempotencyFilter = {
      orgId: tenantId,
      idempotencyKey: input.idempotencyKey,
    };
    let existing = await PurchaseOrderReceipt.findOne(idempotencyFilter).session(session);
    if (existing) {
      assertSameReceiptRequest(existing, requestHash);
      outcome = { receiptId: existing._id, idempotent: true };
      return;
    }

    const organization = await lockOrganization(tenantId, session);
    assertPlanCanWrite(organization);
    existing = await PurchaseOrderReceipt.findOne(idempotencyFilter).session(session);
    if (existing) {
      assertSameReceiptRequest(existing, requestHash);
      outcome = { receiptId: existing._id, idempotent: true };
      return;
    }

    const purchaseOrder = await PurchaseOrder.findOne({
      _id: orderId,
      orgId: tenantId,
    }).session(session);
    if (!purchaseOrder) throw notFound();
    if (!["sent", "partially_received"].includes(purchaseOrder.status)) {
      throw new AppError(
        409,
        "INVALID_PURCHASE_ORDER_TRANSITION",
        "Only sent or partially received purchase orders can be received"
      );
    }

    const storedPurchaseOrder = await PurchaseOrder.findOne({
      _id: orderId,
      orgId: tenantId,
    }).select("items").session(session).lean();
    purchaseOrder.items.forEach((item, index) => {
      if (!storedPurchaseOrder.items[index]._id) {
        item._id = legacyPurchaseOrderItemId(purchaseOrder._id, index);
      }
    });

    const receiptItems = input.items.map(({ itemId, quantity }) => {
      const purchaseOrderItem = purchaseOrder.items.find(
        (item) => String(item._id).toLowerCase() === itemId.toLowerCase()
      );
      if (!purchaseOrderItem) {
        throw new AppError(400, "INVALID_PURCHASE_ORDER_ITEM", "A receipt item does not belong to this purchase order");
      }
      if (!Number.isSafeInteger(quantity) || quantity <= 0) {
        throw new AppError(400, "INVALID_QUANTITY", "Received quantity must be a positive safe integer");
      }
      if (
        !Number.isSafeInteger(purchaseOrderItem.qtyOrdered) ||
        purchaseOrderItem.qtyOrdered <= 0 ||
        !Number.isSafeInteger(purchaseOrderItem.qtyReceived) ||
        purchaseOrderItem.qtyReceived < 0 ||
        quantity > purchaseOrderItem.qtyOrdered - purchaseOrderItem.qtyReceived
      ) {
        throw new AppError(
          409,
          "RECEIVED_QUANTITY_EXCEEDED",
          "Received quantity cannot exceed the remaining quantity on the purchase order"
        );
      }
      return { purchaseOrderItem, quantity };
    });

    const orderItems = purchaseOrder.items.map((item, index) => ({
      productId: String(item.productId),
      variantId: item.variantId ? String(item.variantId) : null,
      itemId: String(item._id || legacyPurchaseOrderItemId(purchaseOrder._id, index)),
    }));
    await validateReferences(
      orgId,
      String(purchaseOrder.supplierId),
      String(purchaseOrder.locationId),
      orderItems,
      session
    );

    const locationId = purchaseOrder.locationId;
    const receiptLogItems = [];
    for (const { purchaseOrderItem, quantity } of receiptItems) {
      const itemId = purchaseOrderItem._id;
      const product = await Product.findOne({
        _id: purchaseOrderItem.productId,
        orgId: tenantId,
        isActive: true,
        deletedAt: null,
      }).session(session);
      const variantId = purchaseOrderItem.variantId || null;
      const stockLevel = await StockLevel.findOne({
        orgId: tenantId,
        locationId,
        productId: purchaseOrderItem.productId,
        variantId,
      }).session(session);
      if (!stockLevel) {
        throw new AppError(
          409,
          "STOCK_LEVEL_NOT_INITIALIZED",
          "Stock has not been initialized for this product and location"
        );
      }
      if (
        !Number.isSafeInteger(stockLevel.quantity) ||
        stockLevel.quantity < 0 ||
        BigInt(stockLevel.quantity) + BigInt(quantity) > BigInt(Number.MAX_SAFE_INTEGER)
      ) {
        throw new AppError(409, "INVALID_STOCK_LEVEL", "Resulting stock exceeds the supported integer range");
      }

      const before = stockLevel.quantity;
      const after = before + quantity;
      const updateResult = await StockLevel.updateOne(
        {
          _id: stockLevel._id,
          orgId: tenantId,
          quantity: before,
        },
        {
          $set: {
            quantity: after,
            lowAlertOpen: after <= (stockLevel.reorderLevel ?? product.reorderLevel),
          },
        },
        { session }
      );
      if (updateResult.matchedCount !== 1) {
        throw new AppError(409, "STOCK_LEVEL_CHANGED", "Stock changed during this operation; retry it");
      }

      const itemRequestHash = createHash("sha256")
        .update(`${requestHash}:${String(itemId)}:${quantity}`)
        .digest("hex");
      const stockIdempotencyKey = `po-${createHash("sha256")
        .update(`${input.idempotencyKey}:${String(itemId)}`)
        .digest("hex")
        .slice(0, 61)}`;
      await StockLog.create(
        [{
          orgId: tenantId,
          productId: purchaseOrderItem.productId,
          variantId,
          locationId,
          movementType: "RESTOCK",
          quantityDelta: quantity,
          quantityBefore: before,
          quantityAfter: after,
          reason: "Purchase order receipt",
          referenceNumber: purchaseOrder.poNumber,
          idempotencyKey: stockIdempotencyKey,
          requestHash: itemRequestHash,
          performedBy: actorId,
        }],
        { session }
      );

      purchaseOrderItem.qtyReceived += quantity;
      receiptLogItems.push({
        itemId,
        productId: purchaseOrderItem.productId,
        variantId,
        quantity,
      });
    }

    purchaseOrder.status = purchaseOrder.items.every(
      (item) => item.qtyReceived === item.qtyOrdered
    ) ? "received" : "partially_received";
    await purchaseOrder.save({ session });

    const [receipt] = await PurchaseOrderReceipt.create(
      [{
        orgId: tenantId,
        purchaseOrderId: orderId,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        items: receiptLogItems,
        performedBy: actorId,
      }],
      { session }
    );
    outcome = { receiptId: receipt._id, idempotent: false };
  });

  if (!outcome) {
    throw new AppError(500, "PURCHASE_ORDER_RECEIPT_FAILED", "Purchase order receipt did not complete");
  }
  const receipt = await PurchaseOrderReceipt.findOne({
    _id: outcome.receiptId,
    orgId: tenantId,
  }).lean();
  if (!receipt) {
    throw new AppError(500, "PURCHASE_ORDER_RECEIPT_FAILED", "Purchase order receipt could not be loaded");
  }
  return {
    receipt: serializeReceipt(receipt),
    idempotent: outcome.idempotent,
    ...(await getPurchaseOrder(orgId, orderId, true)),
  };
}
