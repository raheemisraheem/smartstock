import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";
import { requireRole } from "../middleware/requireRole.js";
import {
  adjustController,
  damageController,
  getStockMovementController,
  listStockMovementsController,
  restockController,
  sellController,
} from "../controllers/stockController.js";
import {
  idParamsSchema,
  stockAdjustmentSchema,
  stockDamageSchema,
  stockMovementListQuerySchema,
  stockOperationSchema,
} from "../validators/inventoryValidators.js";
import { validateBody, validateParams, validateQuery } from "../validators/validate.js";

const router = Router();
const stockOperators = requireRole("owner", "manager", "staff");
const catalogManagers = requireRole("owner", "manager");

router.use(authenticate);

router.post("/restock", stockOperators, validateBody(stockOperationSchema), restockController);
router.post("/sell", stockOperators, validateBody(stockOperationSchema), sellController);
router.post("/adjust", catalogManagers, validateBody(stockAdjustmentSchema), adjustController);
router.post("/damage", catalogManagers, validateBody(stockDamageSchema), damageController);
router.get(
  "/movements",
  stockOperators,
  validateQuery(stockMovementListQuerySchema),
  listStockMovementsController
);
router.get(
  "/movements/:id",
  stockOperators,
  validateParams(idParamsSchema),
  getStockMovementController
);

export default router;
