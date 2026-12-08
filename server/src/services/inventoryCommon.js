import mongoose from "mongoose";
import Category from "../models/Category.js";
import Organization from "../models/Organization.js";
import Product from "../models/Product.js";
import ProductVariant from "../models/ProductVariant.js";
import StockLevel from "../models/StockLevel.js";
import Supplier from "../models/Supplier.js";
import { AppError } from "../utils/AppError.js";

export function toObjectId(value) {
  return value == null ? null : new mongoose.Types.ObjectId(value);
}

export async function withTransaction(work) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export async function lockOrganization(orgId, session) {
  const organization = await Organization.findOneAndUpdate(
    { _id: orgId },
    { $inc: { inventoryWriteVersion: 1 } },
    { returnDocument: "after", session }
  );
  if (!organization) {
    throw new AppError(404, "NOT_FOUND", "Resource not found");
  }
  return organization;
}

export async function insertStockLevels(rows, session) {
  for (let offset = 0; offset < rows.length; offset += 500) {
    await StockLevel.insertMany(rows.slice(offset, offset + 500), {
      ordered: true,
      session,
    });
  }
}

export function assertCategoryInOrganization(orgId, categoryId, session) {
  if (categoryId == null) return null;
  return Category
    .findOne({ _id: categoryId, orgId, isActive: true })
    .session(session)
    .then((category) => {
      if (!category) throw new AppError(404, "NOT_FOUND", "Category not found");
      return category;
    });
}

export async function assertSupplierInOrganization(orgId, supplierId, session) {
  if (supplierId == null) return null;
  let query = Supplier.findOne({
    _id: supplierId,
    orgId: toObjectId(orgId),
    isActive: true,
  });
  if (session) query = query.session(session);
  const supplier = await query;
  if (!supplier) throw new AppError(404, "NOT_FOUND", "Supplier not found");
  return supplier;
}

export async function assertSkuAvailable(orgId, sku, session, excluded = {}) {
  const normalizedSku = sku.trim().toUpperCase();
  const product = await Product.findOne({
    orgId,
    sku: normalizedSku,
    ...(excluded.productId ? { _id: { $ne: excluded.productId } } : {}),
  }).select("_id").session(session);
  const variant = await ProductVariant.findOne({
    orgId,
    sku: normalizedSku,
    ...(excluded.variantId ? { _id: { $ne: excluded.variantId } } : {}),
  }).select("_id").session(session);
  if (product || variant) {
    throw new AppError(409, "SKU_IN_USE", "A product or variant with this SKU already exists in this organization");
  }
}

export function translateDuplicate(error, code, message) {
  if (error?.code === 11000) {
    throw new AppError(409, code, message);
  }
  throw error;
}

export function serializeVariant(variant, canViewCosts) {
  const { _id, orgId, productId, attributes, ...fields } = variant;
  const serialized = {
    id: String(_id),
    ...fields,
    productId: String(productId),
    attributes: attributes instanceof Map ? Object.fromEntries(attributes) : attributes || {},
  };
  if (!canViewCosts) delete serialized.costPrice;
  return serialized;
}

export function serializeProduct(product, canViewCosts) {
  const { _id, orgId, createdBy, ...fields } = product;
  const serialized = {
    id: String(_id),
    ...fields,
    ...(fields.categoryId ? { categoryId: String(fields.categoryId) } : { categoryId: null }),
    ...(fields.supplierId ? { supplierId: String(fields.supplierId) } : { supplierId: null }),
  };
  if (createdBy) serialized.createdBy = String(createdBy);
  if (!canViewCosts) delete serialized.costPrice;
  return serialized;
}
