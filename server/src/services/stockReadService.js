import mongoose from "mongoose";
import Location from "../models/Location.js";
import Product from "../models/Product.js";
import ProductVariant from "../models/ProductVariant.js";
import StockLog from "../models/StockLog.js";
import User from "../models/User.js";
import { AppError } from "../utils/AppError.js";
import { toObjectId } from "./inventoryCommon.js";

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function movementJoinStages() {
  return [
    {
      $lookup: {
        from: Product.collection.name,
        let: { id: "$productId", orgId: "$orgId" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$_id", "$$id"] },
                  { $eq: ["$orgId", "$$orgId"] },
                ],
              },
            },
          },
          { $project: { name: 1, sku: 1, unit: 1 } },
        ],
        as: "product",
      },
    },
    { $unwind: "$product" },
    {
      $lookup: {
        from: ProductVariant.collection.name,
        let: { id: "$variantId", orgId: "$orgId", productId: "$productId" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$_id", "$$id"] },
                  { $eq: ["$orgId", "$$orgId"] },
                  { $eq: ["$productId", "$$productId"] },
                ],
              },
            },
          },
          { $project: { sku: 1, attributes: 1 } },
        ],
        as: "variant",
      },
    },
    { $unwind: { path: "$variant", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: Location.collection.name,
        let: { id: "$locationId", orgId: "$orgId" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$_id", "$$id"] },
                  { $eq: ["$orgId", "$$orgId"] },
                ],
              },
            },
          },
          { $project: { name: 1 } },
        ],
        as: "location",
      },
    },
    { $unwind: "$location" },
    {
      $lookup: {
        from: User.collection.name,
        localField: "performedBy",
        foreignField: "_id",
        pipeline: [{ $project: { name: 1 } }],
        as: "actor",
      },
    },
    { $unwind: { path: "$actor", preserveNullAndEmptyArrays: true } },
    {
      $project: {
        _id: 1,
        product: { id: "$product._id", name: "$product.name", sku: "$product.sku", unit: "$product.unit" },
        variant: {
          $cond: [
            { $ifNull: ["$variant._id", false] },
            { id: "$variant._id", sku: "$variant.sku", attributes: "$variant.attributes" },
            null,
          ],
        },
        location: { id: "$location._id", name: "$location.name" },
        movementType: 1,
        quantityDelta: 1,
        quantityBefore: 1,
        quantityAfter: 1,
        reason: 1,
        referenceNumber: 1,
        performedBy: {
          $cond: [
            { $ifNull: ["$actor._id", false] },
            { id: "$actor._id", name: "$actor.name" },
            null,
          ],
        },
        createdAt: 1,
      },
    },
  ];
}

function pagination(page, limit, total) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

async function buildMovementFilter(orgId, query) {
  const filter = { orgId: toObjectId(orgId) };
  if (query.movementType) filter.movementType = query.movementType;
  if (query.locationId) {
    const location = await Location.exists({
      _id: query.locationId,
      orgId,
    });
    if (!location) throw new AppError(404, "NOT_FOUND", "Location not found");
    filter.locationId = toObjectId(query.locationId);
  }
  if (query.startDate || query.endDate) {
    filter.createdAt = {};
    if (query.startDate) filter.createdAt.$gte = new Date(query.startDate);
    if (query.endDate) filter.createdAt.$lte = new Date(query.endDate);
  }
  if (query.search) {
    const pattern = new RegExp(escapeRegex(query.search), "i");
    const [products, variants] = await Promise.all([
      Product.find({
        orgId,
        $or: [{ name: pattern }, { sku: pattern }],
      }).select("_id").lean(),
      ProductVariant.find({ orgId, sku: pattern }).select("_id").lean(),
    ]);
    const alternatives = [];
    if (products.length) {
      alternatives.push({ productId: { $in: products.map(({ _id }) => _id) } });
    }
    if (variants.length) {
      alternatives.push({ variantId: { $in: variants.map(({ _id }) => _id) } });
    }
    if (!alternatives.length) return null;
    filter.$or = alternatives;
  }
  return filter;
}

export async function listStockMovements(orgId, query) {
  const filter = await buildMovementFilter(orgId, query);
  if (!filter) {
    return {
      movements: [],
      pagination: pagination(query.page, query.limit, 0),
    };
  }

  const result = await StockLog.aggregate([
    { $match: filter },
    {
      $facet: {
        data: [
          { $sort: { createdAt: -1, _id: -1 } },
          { $skip: (query.page - 1) * query.limit },
          { $limit: query.limit },
          ...movementJoinStages(),
        ],
        metadata: [{ $count: "total" }],
      },
    },
  ]).exec();
  const facet = result[0] || { data: [], metadata: [] };
  const total = facet.metadata[0]?.total || 0;
  return {
    movements: facet.data,
    pagination: pagination(query.page, query.limit, total),
  };
}

export async function getStockMovement(orgId, movementId) {
  const [movement] = await StockLog.aggregate([
    {
      $match: {
        _id: new mongoose.Types.ObjectId(movementId),
        orgId: toObjectId(orgId),
      },
    },
    ...movementJoinStages(),
  ]).exec();
  if (!movement) throw new AppError(404, "NOT_FOUND", "Stock movement not found");
  return movement;
}

export async function getStockMovementTrends(orgId, now = new Date()) {
  const start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const trends = await StockLog.aggregate([
    { $match: { orgId: toObjectId(orgId), createdAt: { $gte: start } } },
    {
      $group: {
        _id: {
          $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "UTC" },
        },
        stockIn: {
          $sum: { $cond: [{ $gt: ["$quantityDelta", 0] }, "$quantityDelta", 0] },
        },
        stockOut: {
          $sum: {
            $cond: [
              { $lt: ["$quantityDelta", 0] },
              { $multiply: ["$quantityDelta", -1] },
              0,
            ],
          },
        },
      },
    },
    { $sort: { _id: 1 } },
    {
      $project: {
        _id: 0,
        date: "$_id",
        stockIn: 1,
        stockOut: 1,
      },
    },
  ]).exec();
  for (const trend of trends) {
    if (!Number.isSafeInteger(trend.stockIn) || !Number.isSafeInteger(trend.stockOut)) {
      throw new AppError(500, "MOVEMENT_TOTAL_OVERFLOW", "Stock movement totals exceed the supported integer range");
    }
  }
  return trends;
}
