import Category from "../models/Category.js";
import Location from "../models/Location.js";
import Organization from "../models/Organization.js";
import Product from "../models/Product.js";
import ProductVariant from "../models/ProductVariant.js";
import PurchaseOrder from "../models/PurchaseOrder.js";
import StockLevel from "../models/StockLevel.js";
import { getInventoryLimits } from "../config/inventoryPlans.js";
import { AppError } from "../utils/AppError.js";
import {
  assertCategoryInOrganization,
  assertSupplierInOrganization,
  assertSkuAvailable,
  insertStockLevels,
  lockOrganization,
  serializeProduct,
  serializeVariant,
  toObjectId,
  translateDuplicate,
  withTransaction,
} from "./inventoryCommon.js";

const activeProductFilter = (orgId) => ({
  orgId: toObjectId(orgId),
  isActive: true,
  deletedAt: null,
});

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pagination(page, limit, total) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

async function getActiveLocations(orgId, session) {
  return Location.find({ orgId, isActive: true })
    .select("_id")
    .session(session)
    .lean();
}

async function initializeProductStock(product, locations, session) {
  if (product.hasVariants) return;
  if (!locations.length) {
    throw new AppError(409, "NO_ACTIVE_LOCATION", "Create an active location before adding products");
  }
  await insertStockLevels(
    locations.map((location) => ({
      orgId: product.orgId,
      locationId: location._id,
      productId: product._id,
      variantId: null,
      quantity: 0,
    })),
    session
  );
}

function stockStatusStage() {
  return {
    $addFields: {
      stockStatus: {
        $switch: {
          branches: [
            { case: { $eq: ["$totalStock", 0] }, then: "out_of_stock" },
            { case: { $lte: ["$totalStock", "$reorderLevel"] }, then: "low_stock" },
          ],
          default: "in_stock",
        },
      },
    },
  };
}

export async function listCategories(orgId) {
  const categories = await Category.find({ orgId, isActive: true })
    .sort({ name: 1 })
    .lean();
  return categories.map(({ _id, orgId: tenantId, parentId, ...category }) => ({
    id: String(_id),
    ...category,
    orgId: String(tenantId),
    parentId: parentId ? String(parentId) : null,
  }));
}

export async function createCategory(orgId, input) {
  try {
    const category = await withTransaction(async (session) => {
      await lockOrganization(orgId, session);
      if (input.parentId) {
        const parent = await assertCategoryInOrganization(orgId, toObjectId(input.parentId), session);
        if (parent.parentId) {
          throw new AppError(400, "CATEGORY_DEPTH_EXCEEDED", "Categories can only be nested one level deep");
        }
      }
      const [created] = await Category.create(
        [{ orgId, name: input.name, parentId: toObjectId(input.parentId) }],
        { session }
      );
      return created.toObject();
    });
    return listCategories(orgId).then((categories) =>
      categories.find((item) => item.id === String(category._id))
    );
  } catch (error) {
    translateDuplicate(error, "CATEGORY_NAME_IN_USE", "A category with this name already exists");
  }
}

export async function updateCategory(orgId, categoryId, input) {
  try {
    await withTransaction(async (session) => {
      await lockOrganization(orgId, session);
      const category = await Category.findOne({ _id: categoryId, orgId, isActive: true }).session(session);
      if (!category) throw new AppError(404, "NOT_FOUND", "Category not found");

      if (Object.hasOwn(input, "parentId")) {
        const parentId = toObjectId(input.parentId);
        if (parentId && String(parentId) === String(category._id)) {
          throw new AppError(400, "INVALID_CATEGORY_PARENT", "A category cannot be its own parent");
        }
        if (parentId) {
          const parent = await assertCategoryInOrganization(orgId, parentId, session);
          if (parent.parentId) {
            throw new AppError(400, "CATEGORY_DEPTH_EXCEEDED", "Categories can only be nested one level deep");
          }
          const hasChildren = await Category.exists({
            orgId,
            parentId: category._id,
            isActive: true,
          }).session(session);
          if (hasChildren) {
            throw new AppError(409, "CATEGORY_HAS_CHILDREN", "Move or archive child categories before nesting this category");
          }
        }
        category.parentId = parentId;
      }
      if (input.name !== undefined) category.name = input.name;
      await category.save({ session });
    });
  } catch (error) {
    translateDuplicate(error, "CATEGORY_NAME_IN_USE", "A category with this name already exists");
  }
  return (await listCategories(orgId)).find((item) => item.id === String(categoryId));
}

export async function archiveCategory(orgId, categoryId) {
  await withTransaction(async (session) => {
    await lockOrganization(orgId, session);
    const category = await Category.findOne({ _id: categoryId, orgId, isActive: true }).session(session);
    if (!category) throw new AppError(404, "NOT_FOUND", "Category not found");

    const activeProduct = await Product.exists({
      ...activeProductFilter(orgId),
      categoryId: category._id,
    }).session(session);
    const childCategory = await Category.exists({
      orgId,
      parentId: category._id,
      isActive: true,
    }).session(session);
    if (activeProduct || childCategory) {
      throw new AppError(409, "CATEGORY_IN_USE", "Reassign active products and child categories before archiving");
    }
    category.isActive = false;
    await category.save({ session });
  });
  return { id: String(categoryId), isActive: false };
}

export async function listProducts(orgId, query, canViewCosts) {
  const match = activeProductFilter(orgId);
  if (query.categoryId) {
    const category = await Category.exists({
      _id: toObjectId(query.categoryId),
      orgId,
      isActive: true,
    });
    if (!category) throw new AppError(404, "NOT_FOUND", "Category not found");
    match.categoryId = toObjectId(query.categoryId);
  }
  if (query.supplierId) {
    await assertSupplierInOrganization(orgId, toObjectId(query.supplierId));
    match.supplierId = toObjectId(query.supplierId);
  }
  if (query.search) {
    const search = new RegExp(escapeRegex(query.search), "i");
    match.$or = [{ name: search }, { sku: search }];
  }

  const sortFields = {
    name: "name",
    sku: "sku",
    price: "price",
    quantity: "totalStock",
    createdAt: "createdAt",
  };
  const direction = query.order === "desc" ? -1 : 1;
  const facet = await Product.aggregate([
    { $match: match },
    {
      $lookup: {
        from: StockLevel.collection.name,
        let: { productId: "$_id", orgId: "$orgId" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$productId", "$$productId"] },
                  { $eq: ["$orgId", "$$orgId"] },
                ],
              },
            },
          },
          { $group: { _id: null, quantity: { $sum: "$quantity" } } },
        ],
        as: "stockSummary",
      },
    },
    {
      $addFields: {
        totalStock: { $ifNull: [{ $arrayElemAt: ["$stockSummary.quantity", 0] }, 0] },
      },
    },
    stockStatusStage(),
    ...(query.stockStatus ? [{ $match: { stockStatus: query.stockStatus } }] : []),
    {
      $facet: {
        data: [
          { $sort: { [sortFields[query.sort]]: direction, _id: 1 } },
          { $skip: (query.page - 1) * query.limit },
          { $limit: query.limit },
          { $project: { stockSummary: 0, createdBy: 0 } },
        ],
        metadata: [{ $count: "total" }],
      },
    },
  ]).exec();
  const result = facet[0] || { data: [], metadata: [] };
  const total = result.metadata[0]?.total || 0;
  const products = result.data.map((product) => serializeProduct(product, canViewCosts));
  const organization = await Organization.findById(orgId).select("plan").lean();
  return {
    products,
    pagination: pagination(query.page, query.limit, total),
    limits: getInventoryLimits(organization?.plan),
  };
}

async function getProductDocument(orgId, productId, session) {
  const product = await Product.findOne({
    _id: productId,
    ...activeProductFilter(orgId),
  }).session(session);
  if (!product) throw new AppError(404, "NOT_FOUND", "Product not found");
  return product;
}

export async function getProduct(orgId, productId, canViewCosts) {
  const product = await Product.findOne({
    _id: productId,
    ...activeProductFilter(orgId),
  }).lean();
  if (!product) throw new AppError(404, "NOT_FOUND", "Product not found");

  const [stockSummary, stockByLocation, variants] = await Promise.all([
    StockLevel.aggregate([
      { $match: { orgId: toObjectId(orgId), productId: product._id } },
      { $group: { _id: null, total: { $sum: "$quantity" } } },
    ]).exec(),
    StockLevel.aggregate([
      { $match: { orgId: toObjectId(orgId), productId: product._id } },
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
            { $project: { name: 1 } },
          ],
          as: "location",
        },
      },
      { $unwind: "$location" },
      {
        $group: {
          _id: "$location._id",
          name: { $first: "$location.name" },
          quantity: { $sum: "$quantity" },
        },
      },
      { $sort: { name: 1 } },
    ]).exec(),
    product.hasVariants
      ? ProductVariant.find({ orgId, productId: product._id, isActive: true }).sort({ sku: 1 }).lean()
      : [],
  ]);
  const serialized = serializeProduct(
    { ...product, totalStock: stockSummary[0]?.total || 0 },
    canViewCosts
  );
  return {
    product: serialized,
    variants: variants.map((variant) => serializeVariant(variant, canViewCosts)),
    stockByLocation: stockByLocation.map((location) => ({
      id: String(location._id),
      name: location.name,
      quantity: location.quantity,
    })),
  };
}

export async function createProduct(orgId, userId, input) {
  let productId;
  try {
    productId = await withTransaction(async (session) => {
      const organization = await lockOrganization(orgId, session);
      const limits = getInventoryLimits(organization.plan);
      const activeCount = await Product.countDocuments(activeProductFilter(orgId)).session(session);
      if (activeCount >= limits.products) {
        throw new AppError(403, "PLAN_LIMIT_REACHED", `Your ${organization.plan} plan allows ${limits.products} active products`, {
          resource: "products",
          limit: limits.products,
        });
      }
      if (input.categoryId) {
        await assertCategoryInOrganization(orgId, toObjectId(input.categoryId), session);
      }
      if (input.supplierId) {
        await assertSupplierInOrganization(orgId, toObjectId(input.supplierId), session);
      }
      await assertSkuAvailable(orgId, input.sku, session);
      const locations = await getActiveLocations(orgId, session);
      if (!locations.length) {
        throw new AppError(409, "NO_ACTIVE_LOCATION", "Create an active location before adding products");
      }

      const [product] = await Product.create(
        [{
          ...input,
          orgId,
          createdBy: toObjectId(userId),
          categoryId: toObjectId(input.categoryId),
          supplierId: toObjectId(input.supplierId),
        }],
        { session }
      );
      productId = product._id;
      await initializeProductStock(product, locations, session);
      return product._id;
    });
  } catch (error) {
    translateDuplicate(error, "SKU_IN_USE", "A product with this SKU already exists in this organization");
  }
  return getProduct(orgId, productId, true);
}

export async function updateProduct(orgId, productId, input, canViewCosts) {
  try {
    await withTransaction(async (session) => {
      await lockOrganization(orgId, session);
      const product = await getProductDocument(orgId, productId, session);
      if (input.sku !== undefined) {
        await assertSkuAvailable(orgId, input.sku, session, { productId: product._id });
      }
      if (input.categoryId) {
        await assertCategoryInOrganization(orgId, toObjectId(input.categoryId), session);
      }
      if (Object.hasOwn(input, "supplierId") && input.supplierId !== null) {
        await assertSupplierInOrganization(orgId, toObjectId(input.supplierId), session);
      }

      if (input.hasVariants !== undefined && input.hasVariants !== product.hasVariants) {
        const linkedPurchaseOrder = await PurchaseOrder.exists({
          orgId: toObjectId(orgId),
          "items.productId": product._id,
          status: { $in: ["draft", "sent", "partially_received"] },
        }).session(session);
        if (linkedPurchaseOrder) {
          throw new AppError(
            409,
            "PRODUCT_IN_PURCHASE_ORDER",
            "Cancel open purchase orders before changing variant tracking"
          );
        }
        const hasStock = await StockLevel.exists({
          orgId,
          productId: product._id,
          quantity: { $gt: 0 },
        }).session(session);
        if (hasStock) {
          throw new AppError(409, "PRODUCT_HAS_STOCK", "Variant tracking cannot change while stock exists");
        }
        if (!input.hasVariants) {
          const activeVariants = await ProductVariant.exists({
            orgId,
            productId: product._id,
            isActive: true,
          }).session(session);
          if (activeVariants) {
            throw new AppError(409, "ACTIVE_VARIANTS_EXIST", "Archive active variants before disabling variant tracking");
          }
        }
      }

      for (const [key, value] of Object.entries(input)) {
        if (["categoryId", "supplierId"].includes(key)) {
          product[key] = toObjectId(value);
        } else {
          product[key] = value;
        }
      }
      await product.save({ session });
    });
  } catch (error) {
    translateDuplicate(error, "SKU_IN_USE", "A product with this SKU already exists in this organization");
  }
  return getProduct(orgId, productId, canViewCosts);
}

export async function archiveProduct(orgId, productId) {
  await withTransaction(async (session) => {
    await lockOrganization(orgId, session);
    const product = await getProductDocument(orgId, productId, session);
    const linkedPurchaseOrder = await PurchaseOrder.exists({
      orgId: toObjectId(orgId),
      "items.productId": product._id,
      status: { $in: ["draft", "sent", "partially_received"] },
    }).session(session);
    if (linkedPurchaseOrder) {
      throw new AppError(
        409,
        "PRODUCT_IN_PURCHASE_ORDER",
        "Cancel open purchase orders before archiving this product"
      );
    }
    const hasStock = await StockLevel.exists({
      orgId,
      productId: product._id,
      quantity: { $gt: 0 },
    }).session(session);
    if (hasStock) {
      throw new AppError(409, "PRODUCT_HAS_STOCK", "Transfer or reconcile stock before archiving this product");
    }
    const activeVariant = await ProductVariant.exists({
      orgId,
      productId: product._id,
      isActive: true,
    }).session(session);
    if (activeVariant) {
      throw new AppError(409, "ACTIVE_VARIANTS_EXIST", "Archive active variants before archiving this product");
    }
    product.isActive = false;
    product.deletedAt = new Date();
    await product.save({ session });
  });
  return { id: String(productId), isActive: false };
}

async function getVariantProduct(orgId, productId, session) {
  const product = await Product.findOne({
    _id: productId,
    ...activeProductFilter(orgId),
    hasVariants: true,
  }).session(session);
  if (!product) throw new AppError(404, "NOT_FOUND", "Product not found");
  return product;
}

export async function listVariants(orgId, productId, canViewCosts) {
  await getVariantProduct(orgId, productId);
  const variants = await ProductVariant.find({
    orgId,
    productId,
    isActive: true,
  }).sort({ sku: 1 }).lean();
  return variants.map((variant) => serializeVariant(variant, canViewCosts));
}

export async function createVariant(orgId, productId, input, canViewCosts) {
  let variantId;
  try {
    variantId = await withTransaction(async (session) => {
      await lockOrganization(orgId, session);
      const product = await getVariantProduct(orgId, productId, session);
      await assertSkuAvailable(orgId, input.sku, session);
      const [variant] = await ProductVariant.create(
        [{
          ...input,
          orgId,
          productId: product._id,
          sku: input.sku.toUpperCase(),
          attributes: input.attributes || {},
        }],
        { session }
      );
      variantId = variant._id;
      const locations = await getActiveLocations(orgId, session);
      if (!locations.length) {
        throw new AppError(409, "NO_ACTIVE_LOCATION", "Create an active location before adding variants");
      }
      await insertStockLevels(
        locations.map((location) => ({
          orgId,
          locationId: location._id,
          productId: product._id,
          variantId: variant._id,
          quantity: 0,
        })),
        session
      );
      return variant._id;
    });
  } catch (error) {
    translateDuplicate(error, "SKU_IN_USE", "A product or variant with this SKU already exists in this organization");
  }
  const variant = await ProductVariant.findOne({
    _id: variantId,
    orgId,
    productId,
    isActive: true,
  }).lean();
  return serializeVariant(variant, canViewCosts);
}

export async function updateVariant(orgId, productId, variantId, input, canViewCosts) {
  try {
    await withTransaction(async (session) => {
      await lockOrganization(orgId, session);
      await getVariantProduct(orgId, productId, session);
      const variant = await ProductVariant.findOne({
        _id: variantId,
        orgId,
        productId,
        isActive: true,
      }).session(session);
      if (!variant) throw new AppError(404, "NOT_FOUND", "Variant not found");
      if (input.sku !== undefined) {
        await assertSkuAvailable(orgId, input.sku, session, { variantId: variant._id });
      }
      for (const [key, value] of Object.entries(input)) variant[key] = value;
      await variant.save({ session });
    });
  } catch (error) {
    translateDuplicate(error, "SKU_IN_USE", "A product or variant with this SKU already exists in this organization");
  }
  const variant = await ProductVariant.findOne({
    _id: variantId,
    orgId,
    productId,
    isActive: true,
  }).lean();
  return serializeVariant(variant, canViewCosts);
}

export async function archiveVariant(orgId, productId, variantId) {
  await withTransaction(async (session) => {
    await lockOrganization(orgId, session);
    await getVariantProduct(orgId, productId, session);
    const variant = await ProductVariant.findOne({
      _id: variantId,
      orgId,
      productId,
      isActive: true,
    }).session(session);
    if (!variant) throw new AppError(404, "NOT_FOUND", "Variant not found");
    const linkedPurchaseOrder = await PurchaseOrder.exists({
      orgId: toObjectId(orgId),
      "items.variantId": variant._id,
      status: { $in: ["draft", "sent", "partially_received"] },
    }).session(session);
    if (linkedPurchaseOrder) {
      throw new AppError(
        409,
        "VARIANT_IN_PURCHASE_ORDER",
        "Cancel open purchase orders before archiving this variant"
      );
    }
    const hasStock = await StockLevel.exists({
      orgId,
      productId,
      variantId,
      quantity: { $gt: 0 },
    }).session(session);
    if (hasStock) {
      throw new AppError(409, "VARIANT_HAS_STOCK", "Transfer or reconcile stock before archiving this variant");
    }
    variant.isActive = false;
    await variant.save({ session });
  });
  return { id: String(variantId), isActive: false };
}
