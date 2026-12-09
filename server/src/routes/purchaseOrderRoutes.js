import { Router } from "express";
import {
  cancelPurchaseOrderController,
  createPurchaseOrderController,
  getPurchaseOrderController,
  listPurchaseOrdersController,
  markPurchaseOrderSentController,
  receivePurchaseOrderController,
  updateDraftPurchaseOrderController,
} from "../controllers/purchaseOrderController.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireRole } from "../middleware/requireRole.js";
import {
  createPurchaseOrderSchema,
  purchaseOrderIdParamsSchema,
  purchaseOrderListQuerySchema,
  receivePurchaseOrderSchema,
  updatePurchaseOrderSchema,
} from "../validators/purchaseOrderValidators.js";
import { validateBody, validateParams, validateQuery } from "../validators/validate.js";

const router = Router();
const purchaseOrderManagers = requireRole("owner", "manager");

router.use(authenticate);
router.get("/", validateQuery(purchaseOrderListQuerySchema), listPurchaseOrdersController);
router.get("/:id", validateParams(purchaseOrderIdParamsSchema), getPurchaseOrderController);
router.post(
  "/",
  purchaseOrderManagers,
  validateBody(createPurchaseOrderSchema),
  createPurchaseOrderController
);
router.patch(
  "/:id",
  purchaseOrderManagers,
  validateParams(purchaseOrderIdParamsSchema),
  validateBody(updatePurchaseOrderSchema),
  updateDraftPurchaseOrderController
);
router.post(
  "/:id/send",
  purchaseOrderManagers,
  validateParams(purchaseOrderIdParamsSchema),
  markPurchaseOrderSentController
);
router.post(
  "/:id/cancel",
  purchaseOrderManagers,
  validateParams(purchaseOrderIdParamsSchema),
  cancelPurchaseOrderController
);
router.post(
  "/:id/receive",
  purchaseOrderManagers,
  validateParams(purchaseOrderIdParamsSchema),
  validateBody(receivePurchaseOrderSchema),
  receivePurchaseOrderController
);

export default router;
