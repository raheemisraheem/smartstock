import { z } from "zod";

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid ID");
const optionalContactName = z.string().trim().max(120).nullable().optional();
const optionalEmail = z.string().trim().min(3).max(254).email()
  .transform((value) => value.toLowerCase())
  .nullable()
  .optional();
const optionalPhone = z.string().trim().max(30)
  .regex(/^[+0-9().\-\s]{7,30}$/)
  .nullable()
  .optional();
const optionalGstin = z.string().trim().toUpperCase()
  .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/)
  .nullable()
  .optional();
const optionalAddress = z.string().trim().max(500).nullable().optional();

const supplierFields = {
  name: z.string().trim().min(1).max(160),
  contactName: optionalContactName,
  email: optionalEmail,
  phone: optionalPhone,
  gstin: optionalGstin,
  address: optionalAddress,
  leadTimeDays: z.number().int().safe().nonnegative(),
};

export const createSupplierSchema = z.object({
  name: supplierFields.name,
  contactName: supplierFields.contactName,
  email: supplierFields.email,
  phone: supplierFields.phone,
  gstin: supplierFields.gstin,
  address: supplierFields.address,
  leadTimeDays: supplierFields.leadTimeDays.default(0),
}).strict();

export const updateSupplierSchema = z.object(supplierFields)
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, "At least one field is required");

function positiveInt(defaultValue, maxValue) {
  return z.preprocess(
    (value) => value === undefined ? defaultValue : Number(value),
    z.number().int().min(1).max(maxValue)
  );
}

export const supplierListQuerySchema = z.object({
  page: positiveInt(1, 1_000_000),
  limit: positiveInt(25, 100),
  search: z.string().trim().max(100).default(""),
}).strict();

export const supplierIdParamsSchema = z.object({ id: objectId }).strict();
