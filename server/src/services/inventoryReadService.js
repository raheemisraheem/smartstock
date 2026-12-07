import Location from "../models/Location.js";
import Product from "../models/Product.js";
import ProductVariant from "../models/ProductVariant.js";
import StockLevel from "../models/StockLevel.js";
import { AppError } from "../utils/AppError.js";
import { toObjectId } from "./inventoryCommon.js";
import { getStockMovementTrends } from "./stockReadService.js";

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function checkedInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AppError(500, "INVALID_INVENTORY_TOTAL", `${label} exceeds the supported integer range`);
  }
  return value;
}

function serializeInventoryRow(row) {
  return {
    productId: String(row.productId),
    productName: row.productName,
    sku: row.sku,
    unit: row.unit,
    variant: row.variant
      ? {
          id: String(row.variant.id),
          sku: row.variant.sku,
          attributes: row.variant.attributes || {},
        }
      : null,
    location: {
      id: String(row.location.id),
      name: row.location.name,
      isDefault: row.location.isDefault,
    },
    quantity: row.quantity,
    reorderLevel: row.reorderLevel,
    stockStatus: row.stockStatus,
  };
}

function productAndLocationLookups() {
  return [
    {
      $lookup: {
        from: Product.collection.name,
        let: { productId: "$productId", orgId: "$orgId" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$_id", "$$productId"] },
                  { $eq: ["$orgId", "$$orgId"] },
                  { $eq: ["$isActive", true] },
                  { $eq: ["$deletedAt", null] },
                ],
              },
            },
          },
          {
            $project: {
              name: 1,
              sku: 1,
              unit: 1,
              hasVariants: 1,
              reorderLevel: 1,
              categoryId: 1,
              costPrice: 1,
            },
          },
        ],
        as: "product",
      },
    },
    { $unwind: "$product" },
    {
      $lookup: {
        from: ProductVariant.collection.name,
        let: {
          variantId: "$variantId",
          productId: "$productId",
          orgId: "$orgId",
        },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$_id", "$$variantId"] },
                  { $eq: ["$productId", "$$productId"] },
                  { $eq: ["$orgId", "$$orgId"] },
                  { $eq: ["$isActive", true] },
                ],
              },
            },
          },
          { $project: { sku: 1, attributes: 1, costPrice: 1 } },
        ],
        as: "variant",
      },
    },
    { $unwind: { path: "$variant", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: Location.collection.name,
        let: { locationId: "$locationId", orgId: "$orgId" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$_id", "$$locationId"] },
                  { $eq: ["$orgId", "$$orgId"] },
                  { $eq: ["$isActive", true] },
                ],
              },
            },
          },
          { $project: { name: 1, isDefault: 1 } },
        ],
        as: "location",
      },
    },
    { $unwind: "$location" },
    {
      $match: {
        $or: [
          { variantId: null, "product.hasVariants": false },
          { "variant._id": { $exists: true }, "product.hasVariants": true },
        ],
      },
    },
    {
      $addFields: {
        effectiveReorderLevel: { $ifNull: ["$reorderLevel", "$product.reorderLevel"] },
        effectiveCostPrice: { $ifNull: ["$variant.costPrice", "$product.costPrice"] },
        stockStatus: {
          $switch: {
            branches: [
              { case: { $eq: ["$quantity", 0] }, then: "out_of_stock" },
              {
                case: {
                  $and: [
                    { $gt: ["$quantity", 0] },
                    {
                      $lte: [
                        "$quantity",
                        { $ifNull: ["$reorderLevel", "$product.reorderLevel"] },
                      ],
                    },
                  ],
                },
                then: "low_stock",
              },
            ],
            default: "in_stock",
          },
        },
      },
    },
  ];
}

function pagination(page, limit, total) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

export async function listInventory(orgId, query) {
  if (query.locationId) {
    const location = await Location.exists({
      _id: query.locationId,
      orgId,
      isActive: true,
    });
    if (!location) throw new AppError(404, "NOT_FOUND", "Location not found");
  }

  const initialMatch = { orgId: toObjectId(orgId) };
  if (query.locationId) initialMatch.locationId = toObjectId(query.locationId);
  const pipeline = [
    { $match: initialMatch },
    ...productAndLocationLookups(),
    ...(query.search
      ? [{
          $match: {
            $or: [
              { "product.name": new RegExp(escapeRegex(query.search), "i") },
              { "product.sku": new RegExp(escapeRegex(query.search), "i") },
              { "variant.sku": new RegExp(escapeRegex(query.search), "i") },
            ],
          },
        }]
      : []),
    ...(query.stockStatus ? [{ $match: { stockStatus: query.stockStatus } }] : []),
  ];
  const sortFields = {
    name: "product.name",
    sku: "product.sku",
    quantity: "quantity",
    updatedAt: "updatedAt",
  };
  const direction = query.order === "desc" ? -1 : 1;
  const result = await StockLevel.aggregate([
    ...pipeline,
    {
      $facet: {
        data: [
          { $sort: { [sortFields[query.sort]]: direction, _id: 1 } },
          { $skip: (query.page - 1) * query.limit },
          { $limit: query.limit },
          {
            $project: {
              productId: "$product._id",
              productName: "$product.name",
              sku: "$product.sku",
              unit: "$product.unit",
              variant: {
                $cond: [
                  { $ifNull: ["$variant._id", false] },
                  {
                    id: "$variant._id",
                    sku: "$variant.sku",
                    attributes: "$variant.attributes",
                  },
                  null,
                ],
              },
              location: {
                id: "$location._id",
                name: "$location.name",
                isDefault: "$location.isDefault",
              },
              quantity: 1,
              reorderLevel: "$effectiveReorderLevel",
              stockStatus: 1,
            },
          },
        ],
        metadata: [{ $count: "total" }],
      },
    },
  ]).exec();
  const facet = result[0] || { data: [], metadata: [] };
  const total = facet.metadata[0]?.total || 0;
  return {
    items: facet.data.map(serializeInventoryRow),
    pagination: pagination(query.page, query.limit, total),
  };
}

export async function getDashboardSummary(orgId, canViewCosts) {
  const tenantId = toObjectId(orgId);
  const [totalProducts, totals, movementTrends] = await Promise.all([
    Product.countDocuments({ orgId: tenantId, isActive: true, deletedAt: null }),
    StockLevel.aggregate([
      { $match: { orgId: tenantId } },
      ...productAndLocationLookups(),
      {
        $group: {
          _id: null,
          totalStockUnits: { $sum: "$quantity" },
          lowStockItems: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gt: ["$quantity", 0] },
                    { $lte: ["$quantity", "$effectiveReorderLevel"] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          outOfStockItems: {
            $sum: { $cond: [{ $eq: ["$quantity", 0] }, 1, 0] },
          },
        },
      },
    ]).exec(),
    getStockMovementTrends(orgId),
  ]);
  const result = totals[0] || {
    totalStockUnits: 0,
    lowStockItems: 0,
    outOfStockItems: 0,
  };
  const summary = {
    totalProducts,
    totalStockUnits: checkedInteger(result.totalStockUnits, "Total stock"),
    lowStockItems: result.lowStockItems,
    outOfStockItems: result.outOfStockItems,
    movementTrends,
  };

  if (canViewCosts) {
    const costGroups = await StockLevel.aggregate([
      { $match: { orgId: tenantId } },
      ...productAndLocationLookups(),
      {
        $group: {
          _id: "$effectiveCostPrice",
          quantity: { $sum: "$quantity" },
        },
      },
    ]).exec();
    let stockValuationPaise = 0n;
    for (const group of costGroups) {
      if (group._id == null) continue;
      const cost = checkedInteger(group._id, "Unit cost");
      const quantity = checkedInteger(group.quantity, "Stock quantity");
      stockValuationPaise += BigInt(cost) * BigInt(quantity);
    }
    if (stockValuationPaise > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new AppError(500, "VALUATION_OVERFLOW", "Stock valuation exceeds the supported integer range");
    }
    summary.stockValuationPaise = Number(stockValuationPaise);
  }
  return summary;
}
