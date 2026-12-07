import {
  archiveCategory,
  archiveProduct,
  archiveVariant,
  createCategory,
  createProduct,
  createVariant,
  getProduct,
  listCategories,
  listProducts,
  listVariants,
  updateCategory,
  updateProduct,
  updateVariant,
} from "../services/catalogService.js";
import {
  createLocation,
  listLocations,
  updateLocation,
} from "../services/locationService.js";
import {
  getDashboardSummary,
  listInventory,
} from "../services/inventoryReadService.js";
import { asyncHandler } from "../utils/asyncHandler.js";

function canViewCosts(req) {
  return req.auth.role === "owner" || req.auth.role === "manager";
}

export const getProductsController = asyncHandler(async (req, res) => {
  const result = await listProducts(req.auth.orgId, req.validatedQuery, canViewCosts(req));
  return res.json(result);
});

export const createProductController = asyncHandler(async (req, res) => {
  const product = await createProduct(req.auth.orgId, req.auth.userId, req.body);
  return res.status(201).json({ product: product.product });
});

export const getProductController = asyncHandler(async (req, res) => {
  const result = await getProduct(req.auth.orgId, req.validatedParams.id, canViewCosts(req));
  return res.json(result);
});

export const updateProductController = asyncHandler(async (req, res) => {
  const result = await updateProduct(
    req.auth.orgId,
    req.validatedParams.id,
    req.body,
    canViewCosts(req)
  );
  return res.json({ product: result.product });
});

export const archiveProductController = asyncHandler(async (req, res) => {
  const product = await archiveProduct(req.auth.orgId, req.validatedParams.id);
  return res.json({ product });
});

export const getCategoriesController = asyncHandler(async (req, res) => {
  const categories = await listCategories(req.auth.orgId);
  return res.json({ categories });
});

export const createCategoryController = asyncHandler(async (req, res) => {
  const category = await createCategory(req.auth.orgId, req.body);
  return res.status(201).json({ category });
});

export const updateCategoryController = asyncHandler(async (req, res) => {
  const category = await updateCategory(
    req.auth.orgId,
    req.validatedParams.id,
    req.body
  );
  return res.json({ category });
});

export const archiveCategoryController = asyncHandler(async (req, res) => {
  const category = await archiveCategory(req.auth.orgId, req.validatedParams.id);
  return res.json({ category });
});

export const getVariantsController = asyncHandler(async (req, res) => {
  const variants = await listVariants(
    req.auth.orgId,
    req.validatedParams.id,
    canViewCosts(req)
  );
  return res.json({ variants });
});

export const createVariantController = asyncHandler(async (req, res) => {
  const variant = await createVariant(
    req.auth.orgId,
    req.validatedParams.id,
    req.body,
    canViewCosts(req)
  );
  return res.status(201).json({ variant });
});

export const updateVariantController = asyncHandler(async (req, res) => {
  const variant = await updateVariant(
    req.auth.orgId,
    req.validatedParams.id,
    req.validatedParams.variantId,
    req.body,
    canViewCosts(req)
  );
  return res.json({ variant });
});

export const archiveVariantController = asyncHandler(async (req, res) => {
  const variant = await archiveVariant(
    req.auth.orgId,
    req.validatedParams.id,
    req.validatedParams.variantId
  );
  return res.json({ variant });
});

export const getLocationsController = asyncHandler(async (req, res) => {
  const includeInactive =
    req.validatedQuery.includeInactive === "true" && canViewCosts(req);
  return res.json(await listLocations(req.auth.orgId, includeInactive));
});

export const createLocationController = asyncHandler(async (req, res) => {
  const result = await createLocation(req.auth.orgId, req.body);
  return res.status(201).json(result);
});

export const updateLocationController = asyncHandler(async (req, res) => {
  const result = await updateLocation(
    req.auth.orgId,
    req.validatedParams.id,
    req.body
  );
  return res.json(result);
});

export const getInventoryController = asyncHandler(async (req, res) => {
  const result = await listInventory(req.auth.orgId, req.validatedQuery);
  return res.json(result);
});

export const getDashboardSummaryController = asyncHandler(async (req, res) => {
  const summary = await getDashboardSummary(req.auth.orgId, canViewCosts(req));
  return res.json({ summary });
});
