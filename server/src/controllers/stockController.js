import {
  getStockMovement,
  listStockMovements,
} from "../services/stockReadService.js";
import { performStockMovement } from "../services/stockMovementService.js";
import { asyncHandler } from "../utils/asyncHandler.js";

function createOperationController(type) {
  return asyncHandler(async (req, res) => {
    const result = await performStockMovement(
      req.auth.orgId,
      req.auth.userId,
      type,
      req.body
    );
    return res.status(result.idempotent ? 200 : 201).json(result);
  });
}

export const restockController = createOperationController("RESTOCK");
export const sellController = createOperationController("SALE");
export const adjustController = createOperationController("ADJUSTMENT");
export const damageController = createOperationController("DAMAGE");

export const listStockMovementsController = asyncHandler(async (req, res) => {
  const result = await listStockMovements(req.auth.orgId, req.validatedQuery);
  return res.json(result);
});

export const getStockMovementController = asyncHandler(async (req, res) => {
  const movement = await getStockMovement(req.auth.orgId, req.validatedParams.id);
  return res.json({ movement });
});
