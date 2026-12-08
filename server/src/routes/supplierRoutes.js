import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";
import { requireRole } from "../middleware/requireRole.js";
import { validateBody, validateParams, validateQuery } from "../validators/validate.js";
import {
  createSupplierSchema,
  supplierIdParamsSchema,
  supplierListQuerySchema,
  updateSupplierSchema,
} from "../validators/supplierValidators.js";
import {
  archiveSupplierController,
  createSupplierController,
  getSupplierController,
  listSuppliersController,
  updateSupplierController,
} from "../controllers/supplierController.js";

const router = Router();
const supplierManagers = requireRole("owner", "manager");

router.use(authenticate);
router.get("/", validateQuery(supplierListQuerySchema), listSuppliersController);
router.get("/:id", validateParams(supplierIdParamsSchema), getSupplierController);
router.post("/", supplierManagers, validateBody(createSupplierSchema), createSupplierController);
router.patch(
  "/:id",
  supplierManagers,
  validateParams(supplierIdParamsSchema),
  validateBody(updateSupplierSchema),
  updateSupplierController
);
router.delete(
  "/:id",
  supplierManagers,
  validateParams(supplierIdParamsSchema),
  archiveSupplierController
);

export default router;
