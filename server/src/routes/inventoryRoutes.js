import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";
import { requireRole } from "../middleware/requireRole.js";
import { validateBody, validateParams, validateQuery } from "../validators/validate.js";
import {
  createCategorySchema,
  createLocationSchema,
  createProductSchema,
  createVariantSchema,
  idParamsSchema,
  inventoryListQuerySchema,
  locationListQuerySchema,
  productIdParamsSchema,
  productListQuerySchema,
  productVariantParamsSchema,
  updateCategorySchema,
  updateLocationSchema,
  updateProductSchema,
  updateVariantSchema,
} from "../validators/inventoryValidators.js";
import {
  archiveCategoryController,
  archiveProductController,
  archiveVariantController,
  createCategoryController,
  createLocationController,
  createProductController,
  createVariantController,
  getCategoriesController,
  getDashboardSummaryController,
  getInventoryController,
  getLocationsController,
  getProductController,
  getProductsController,
  getVariantsController,
  updateCategoryController,
  updateLocationController,
  updateProductController,
  updateVariantController,
} from "../controllers/inventoryController.js";

const router = Router();
const catalogManagers = requireRole("owner", "manager");

router.use(authenticate);

router.get("/products", validateQuery(productListQuerySchema), getProductsController);
router.post("/products", catalogManagers, validateBody(createProductSchema), createProductController);
router.get(
  "/products/:id/variants",
  validateParams(productIdParamsSchema),
  getVariantsController
);
router.post(
  "/products/:id/variants",
  catalogManagers,
  validateParams(productIdParamsSchema),
  validateBody(createVariantSchema),
  createVariantController
);
router.patch(
  "/products/:id/variants/:variantId",
  catalogManagers,
  validateParams(productVariantParamsSchema),
  validateBody(updateVariantSchema),
  updateVariantController
);
router.delete(
  "/products/:id/variants/:variantId",
  catalogManagers,
  validateParams(productVariantParamsSchema),
  archiveVariantController
);
router.get("/products/:id", validateParams(productIdParamsSchema), getProductController);
router.patch(
  "/products/:id",
  catalogManagers,
  validateParams(productIdParamsSchema),
  validateBody(updateProductSchema),
  updateProductController
);
router.delete(
  "/products/:id",
  catalogManagers,
  validateParams(productIdParamsSchema),
  archiveProductController
);

router.get("/categories", getCategoriesController);
router.post("/categories", catalogManagers, validateBody(createCategorySchema), createCategoryController);
router.patch(
  "/categories/:id",
  catalogManagers,
  validateParams(idParamsSchema),
  validateBody(updateCategorySchema),
  updateCategoryController
);
router.delete(
  "/categories/:id",
  catalogManagers,
  validateParams(idParamsSchema),
  archiveCategoryController
);

router.get(
  "/locations",
  validateQuery(locationListQuerySchema),
  getLocationsController
);
router.post("/locations", catalogManagers, validateBody(createLocationSchema), createLocationController);
router.patch(
  "/locations/:id",
  catalogManagers,
  validateParams(idParamsSchema),
  validateBody(updateLocationSchema),
  updateLocationController
);

router.get("/inventory", validateQuery(inventoryListQuerySchema), getInventoryController);
router.get("/dashboard/summary", getDashboardSummaryController);

export default router;
