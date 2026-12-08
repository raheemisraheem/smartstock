import { z } from "zod";

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid ID");
const optionalObjectId = objectId.nullable().optional();
const safeInteger = z.number().int().safe();
const paise = safeInteger.nonnegative();
const reorderLevel = safeInteger.nonnegative();
const optionalText = (max) => z.string().trim().max(max).nullable().optional();

const productFields = {
  name: z.string().trim().min(1).max(160),
  sku: z.string().trim().min(1).max(80).regex(/^[\w.-]+$/),
  barcode: optionalText(128),
  categoryId: optionalObjectId,
  supplierId: optionalObjectId,
  unit: z.enum(["pcs", "kg", "g", "l", "ml", "box", "pack"]),
  hsnCode: z.string().trim().regex(/^\d{4,8}$/).nullable().optional(),
  gstRate: z.union([z.literal(0), z.literal(5), z.literal(12), z.literal(18), z.literal(28)]),
  price: paise,
  costPrice: paise.nullable().optional(),
  reorderLevel,
  hasVariants: z.boolean(),
};

export const createProductSchema = z.object({
  name: productFields.name,
  sku: productFields.sku,
  barcode: productFields.barcode,
  categoryId: productFields.categoryId,
  supplierId: productFields.supplierId,
  unit: productFields.unit,
  hsnCode: productFields.hsnCode,
  gstRate: productFields.gstRate.optional(),
  price: productFields.price,
  costPrice: productFields.costPrice,
  reorderLevel: productFields.reorderLevel.optional(),
  hasVariants: productFields.hasVariants.optional(),
}).strict();

export const updateProductSchema = z.object(productFields)
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, "At least one field is required");

const categoryFields = {
  name: z.string().trim().min(1).max(80),
  parentId: optionalObjectId,
};

export const createCategorySchema = z.object({
  name: categoryFields.name,
  parentId: categoryFields.parentId,
}).strict();

export const updateCategorySchema = z.object(categoryFields)
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, "At least one field is required");

const attributes = z.record(
  z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/),
  z.string().trim().min(1).max(80)
).refine((value) => Object.keys(value).length <= 10, "A variant can have at most 10 attributes");

const variantFields = {
  sku: productFields.sku,
  attributes,
  price: paise.nullable().optional(),
  costPrice: paise.nullable().optional(),
  barcode: optionalText(128),
};

export const createVariantSchema = z.object({
  sku: variantFields.sku,
  attributes: variantFields.attributes.optional(),
  price: variantFields.price,
  costPrice: variantFields.costPrice,
  barcode: variantFields.barcode,
}).strict();

export const updateVariantSchema = z.object(variantFields)
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, "At least one field is required");

export const createLocationSchema = z.object({
  name: z.string().trim().min(1).max(100),
  address: z.string().trim().max(500).nullable().optional(),
  isDefault: z.boolean().optional(),
}).strict();

export const locationListQuerySchema = z.object({
  includeInactive: z.enum(["true", "false"]).optional(),
}).strict();

export const updateLocationSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  address: z.string().trim().max(500).nullable().optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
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

const paginationFields = {
  page: positiveInt(1, 1_000_000),
  limit: positiveInt(25, 100),
  order: z.enum(["asc", "desc"]).default("asc"),
};

export const productListQuerySchema = z.object({
  ...paginationFields,
  search: z.string().trim().max(100).default(""),
  categoryId: objectId.optional(),
  supplierId: objectId.optional(),
  stockStatus: z.enum(["in_stock", "low_stock", "out_of_stock"]).optional(),
  sort: z.enum(["name", "sku", "price", "quantity", "createdAt"]).default("name"),
}).strict();

export const inventoryListQuerySchema = z.object({
  ...paginationFields,
  search: z.string().trim().max(100).default(""),
  locationId: objectId.optional(),
  stockStatus: z.enum(["in_stock", "low_stock", "out_of_stock"]).optional(),
  sort: z.enum(["name", "sku", "quantity", "updatedAt"]).default("name"),
}).strict();

const stockMovementType = z.enum(["RESTOCK", "SALE", "ADJUSTMENT", "DAMAGE"]);
const positiveQuantity = safeInteger.int().positive();
const movementFields = {
  productId: objectId,
  variantId: optionalObjectId,
  locationId: objectId,
  quantity: positiveQuantity,
  reason: optionalText(500),
  referenceNumber: optionalText(100),
  idempotencyKey: z.string().uuid(),
};

export const stockOperationSchema = z.object(movementFields).strict();
export const stockDamageSchema = z.object({
  ...movementFields,
  reason: z.string().trim().min(1).max(500),
}).strict();
export const stockAdjustmentSchema = z.object({
  ...movementFields,
  quantity: safeInteger.nonnegative(),
  reason: z.string().trim().min(1).max(500),
}).strict();

export const stockMovementListQuerySchema = z.object({
  page: positiveInt(1, 1_000_000),
  limit: positiveInt(25, 100),
  movementType: stockMovementType.optional(),
  search: z.string().trim().max(100).default(""),
  locationId: objectId.optional(),
  startDate: z.string().datetime({ offset: true }).optional(),
  endDate: z.string().datetime({ offset: true }).optional(),
}).strict().refine(
  (query) => !query.startDate || !query.endDate || Date.parse(query.startDate) <= Date.parse(query.endDate),
  { message: "Start date must be before or equal to end date" }
);

export const idParamsSchema = z.object({ id: objectId }).strict();
export const productIdParamsSchema = z.object({ id: objectId }).strict();
export const productVariantParamsSchema = z.object({
  id: objectId,
  variantId: objectId,
}).strict();

