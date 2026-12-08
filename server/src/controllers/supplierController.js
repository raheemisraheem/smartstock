import {
  archiveSupplier,
  createSupplier,
  getSupplier,
  listSuppliers,
  updateSupplier,
} from "../services/supplierService.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const listSuppliersController = asyncHandler(async (req, res) => {
  return res.json(await listSuppliers(req.auth.orgId, req.validatedQuery));
});

export const getSupplierController = asyncHandler(async (req, res) => {
  return res.json(await getSupplier(req.auth.orgId, req.validatedParams.id));
});

export const createSupplierController = asyncHandler(async (req, res) => {
  const result = await createSupplier(req.auth.orgId, req.body);
  return res.status(201).json(result);
});

export const updateSupplierController = asyncHandler(async (req, res) => {
  return res.json(
    await updateSupplier(req.auth.orgId, req.validatedParams.id, req.body)
  );
});

export const archiveSupplierController = asyncHandler(async (req, res) => {
  return res.json(
    await archiveSupplier(req.auth.orgId, req.validatedParams.id)
  );
});
