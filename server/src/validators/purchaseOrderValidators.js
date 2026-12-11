import { z } from "zod";

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid ID");
const safeInteger = z.number().int().safe();
const purchaseOrderItem = z.object({
  productId: objectId,
  variantId: objectId.nullable().optional(),
  qtyOrdered: safeInteger.positive(),
  unitCost: safeInteger.nonnegative(),
}).strict();
const purchaseOrderItems = z.array(purchaseOrderItem).min(1).max(100);

export const createPurchaseOrderSchema = z.object({
  idempotencyKey: z.string().uuid(),
  supplierId: objectId,
  locationId: objectId,
  items: purchaseOrderItems,
}).strict();

export const updatePurchaseOrderSchema = z.object({
  supplierId: objectId.optional(),
  locationId: objectId.optional(),
  items: purchaseOrderItems.optional(),
}).strict().refine(
  (body) => Object.keys(body).length > 0,
  "At least one field is required"
);

function positiveInt(defaultValue, maxValue) {
  return z.preprocess(
    (value) => value === undefined ? defaultValue : Number(value),
    z.number().int().min(1).max(maxValue)
  );
}

export const purchaseOrderListQuerySchema = z.object({
  page: positiveInt(1, 1_000_000),
  limit: positiveInt(25, 100),
  search: z.string().trim().max(100).default(""),
  status: z.enum(["draft", "sent", "partially_received", "received", "cancelled"]).optional(),
}).strict();

export const receivePurchaseOrderSchema = z.object({
  idempotencyKey: z.string().uuid(),
  items: z.array(z.object({
    itemId: objectId,
    quantity: safeInteger.positive(),
  }).strict()).min(1).max(100).refine(
    (items) => new Set(items.map((item) => item.itemId.toLowerCase())).size === items.length,
    "Each purchase order item may be received only once per request"
  ),
}).strict();

export const purchaseOrderIdParamsSchema = z.object({
  id: objectId,
}).strict();
