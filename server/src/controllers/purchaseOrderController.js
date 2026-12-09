import {
  cancelPurchaseOrder,
  createPurchaseOrder,
  getPurchaseOrder,
  listPurchaseOrders,
  markPurchaseOrderSent,
  receivePurchaseOrder,
  updateDraftPurchaseOrder,
} from "../services/purchaseOrderService.js";
import { asyncHandler } from "../utils/asyncHandler.js";

function canViewCosts(req) {
  return req.auth.role === "owner" || req.auth.role === "manager";
}

export const listPurchaseOrdersController = asyncHandler(async (req, res) => {
  return res.json(
    await listPurchaseOrders(
      req.auth.orgId,
      req.validatedQuery,
      canViewCosts(req)
    )
  );
});

export const getPurchaseOrderController = asyncHandler(async (req, res) => {
  return res.json(
    await getPurchaseOrder(
      req.auth.orgId,
      req.validatedParams.id,
      canViewCosts(req)
    )
  );
});

export const createPurchaseOrderController = asyncHandler(async (req, res) => {
  const result = await createPurchaseOrder(
    req.auth.orgId,
    req.body,
    canViewCosts(req)
  );
  return res.status(201).json(result);
});

export const updateDraftPurchaseOrderController = asyncHandler(async (req, res) => {
  return res.json(
    await updateDraftPurchaseOrder(
      req.auth.orgId,
      req.validatedParams.id,
      req.body,
      canViewCosts(req)
    )
  );
});

export const markPurchaseOrderSentController = asyncHandler(async (req, res) => {
  return res.json(
    await markPurchaseOrderSent(
      req.auth.orgId,
      req.validatedParams.id,
      canViewCosts(req)
    )
  );
});

export const cancelPurchaseOrderController = asyncHandler(async (req, res) => {
  return res.json(
    await cancelPurchaseOrder(
      req.auth.orgId,
      req.validatedParams.id,
      canViewCosts(req)
    )
  );
});

export const receivePurchaseOrderController = asyncHandler(async (req, res) => {
  const result = await receivePurchaseOrder(
    req.auth.orgId,
    req.auth.userId,
    req.validatedParams.id,
    req.body
  );
  return res.json(result);
});
