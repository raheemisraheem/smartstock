import { createHash } from "node:crypto";
import Location from "../models/Location.js";
import Product from "../models/Product.js";
import ProductVariant from "../models/ProductVariant.js";
import StockLevel from "../models/StockLevel.js";
import StockLog from "../models/StockLog.js";
import { AppError } from "../utils/AppError.js";
import { lockOrganization, toObjectId, withTransaction } from "./inventoryCommon.js";
import { getStockMovement } from "./stockReadService.js";

function createRequestHash(type, input) {
  const payload = {
    type,
    productId: input.productId,
    variantId: input.variantId || null,
    locationId: input.locationId,
    quantity: input.quantity,
    reason: input.reason || null,
    referenceNumber: input.referenceNumber || null,
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function assertSameIdempotentRequest(existing, requestHash) {
  if (existing.requestHash !== requestHash) {
    throw new AppError(
      409,
      "IDEMPOTENCY_KEY_REUSED",
      "This idempotency key was already used for a different stock operation"
    );
  }
}

function calculateMovement(type, requestedQuantity, before) {
  if (!Number.isSafeInteger(before) || before < 0) {
    throw new AppError(409, "INVALID_STOCK_LEVEL", "The current stock quantity is invalid");
  }
  if (!Number.isSafeInteger(requestedQuantity) || requestedQuantity < 0) {
    throw new AppError(400, "INVALID_QUANTITY", "Quantity must be a non-negative safe integer");
  }

  let afterBigInt;
  if (type === "RESTOCK") {
    if (requestedQuantity === 0) {
      throw new AppError(400, "INVALID_QUANTITY", "Restock quantity must be greater than zero");
    }
    afterBigInt = BigInt(before) + BigInt(requestedQuantity);
  } else if (type === "ADJUSTMENT") {
    afterBigInt = BigInt(requestedQuantity);
  } else {
    if (requestedQuantity === 0) {
      throw new AppError(400, "INVALID_QUANTITY", "Movement quantity must be greater than zero");
    }
    if (requestedQuantity > before) {
      throw new AppError(409, "INSUFFICIENT_STOCK", "The requested quantity exceeds available stock");
    }
    afterBigInt = BigInt(before) - BigInt(requestedQuantity);
  }

  if (afterBigInt > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new AppError(400, "INVALID_QUANTITY", "Resulting stock exceeds the supported integer range");
  }
  const after = Number(afterBigInt);
  return { after, delta: after - before };
}

function validateIdempotencyKey(existing, requestHash) {
  if (!existing) return false;
  assertSameIdempotentRequest(existing, requestHash);
  return true;
}

export async function performStockMovement(orgId, userId, type, input) {
  const tenantId = toObjectId(orgId);
  const actorId = toObjectId(userId);
  const requestHash = createRequestHash(type, input);
  let outcome;

  await withTransaction(async (session) => {
    const idempotencyFilter = {
      orgId: tenantId,
      idempotencyKey: input.idempotencyKey,
    };
    let existing = await StockLog.findOne(idempotencyFilter).session(session);
    if (validateIdempotencyKey(existing, requestHash)) {
      outcome = { movementId: existing._id, idempotent: true };
      return;
    }

    await lockOrganization(tenantId, session);
    existing = await StockLog.findOne(idempotencyFilter).session(session);
    if (validateIdempotencyKey(existing, requestHash)) {
      outcome = { movementId: existing._id, idempotent: true };
      return;
    }

    const product = await Product.findOne({
      _id: input.productId,
      orgId: tenantId,
      isActive: true,
      deletedAt: null,
    }).session(session);
    if (!product) throw new AppError(404, "NOT_FOUND", "Product not found");

    const variantId = input.variantId || null;
    let variant = null;
    if (product.hasVariants) {
      if (!variantId) {
        throw new AppError(400, "VARIANT_REQUIRED", "Select an active variant for this product");
      }
      variant = await ProductVariant.findOne({
        _id: variantId,
        orgId: tenantId,
        productId: product._id,
        isActive: true,
      }).session(session);
      if (!variant) throw new AppError(404, "NOT_FOUND", "Product variant not found");
    } else if (variantId) {
      throw new AppError(400, "VARIANT_NOT_ALLOWED", "This product does not have variants");
    }

    const location = await Location.findOne({
      _id: input.locationId,
      orgId: tenantId,
      isActive: true,
    }).session(session);
    if (!location) throw new AppError(404, "NOT_FOUND", "Location not found");

    const stockLevel = await StockLevel.findOne({
      orgId: tenantId,
      productId: product._id,
      variantId: variant?._id || null,
      locationId: location._id,
    }).session(session);
    if (!stockLevel) {
      throw new AppError(
        409,
        "STOCK_LEVEL_NOT_INITIALIZED",
        "Stock has not been initialized for this product and location"
      );
    }

    const { after, delta } = calculateMovement(type, input.quantity, stockLevel.quantity);
    const effectiveReorderLevel = stockLevel.reorderLevel ?? product.reorderLevel;
    const updateResult = await StockLevel.updateOne(
      {
        _id: stockLevel._id,
        orgId: tenantId,
        quantity: stockLevel.quantity,
      },
      {
        $set: {
          quantity: after,
          lowAlertOpen: after <= effectiveReorderLevel,
        },
      },
      { session }
    );
    if (updateResult.matchedCount !== 1) {
      throw new AppError(409, "STOCK_LEVEL_CHANGED", "Stock changed during this operation; retry it");
    }

    const [movement] = await StockLog.create(
      [{
        orgId: tenantId,
        productId: product._id,
        variantId: variant?._id || null,
        locationId: location._id,
        movementType: type,
        quantityDelta: delta,
        quantityBefore: stockLevel.quantity,
        quantityAfter: after,
        reason: input.reason || null,
        referenceNumber: input.referenceNumber || null,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        performedBy: actorId,
      }],
      { session }
    );
    outcome = { movementId: movement._id, idempotent: false };
  });

  if (!outcome) {
    throw new AppError(500, "STOCK_OPERATION_FAILED", "Stock operation did not complete");
  }
  const movement = await getStockMovement(orgId, outcome.movementId);
  return { movement, idempotent: outcome.idempotent };
}
