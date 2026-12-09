import Organization from "../models/Organization.js";
import Product from "../models/Product.js";
import PurchaseOrder from "../models/PurchaseOrder.js";
import Supplier from "../models/Supplier.js";
import { getInventoryLimits } from "../config/inventoryPlans.js";
import { AppError } from "../utils/AppError.js";
import {
  lockOrganization,
  toObjectId,
  withTransaction,
} from "./inventoryCommon.js";

const activeSupplierFilter = (orgId) => ({
  orgId: toObjectId(orgId),
  isActive: true,
});

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function serializeSupplier(supplier) {
  const { _id, orgId, ...fields } = supplier;
  return { id: String(_id), ...fields };
}

function notFound() {
  return new AppError(404, "NOT_FOUND", "Supplier not found");
}

export async function listSuppliers(orgId, query) {
  const filter = activeSupplierFilter(orgId);
  if (query.search) {
    const search = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [
      { name: search },
      { contactName: search },
      { email: search },
      { phone: search },
      { gstin: search },
      { address: search },
    ];
  }

  const [suppliers, total, activeCount, organization] = await Promise.all([
    Supplier.find(filter)
      .sort({ name: 1, _id: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Supplier.countDocuments(filter),
    Supplier.countDocuments(activeSupplierFilter(orgId)),
    Organization.findById(orgId).select("plan").lean(),
  ]);
  const supplierLimit = getInventoryLimits(organization?.plan).suppliers;

  return {
    suppliers: suppliers.map(serializeSupplier),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
    usage: { activeSuppliers: activeCount },
    limits: { suppliers: supplierLimit },
  };
}

export async function getSupplier(orgId, supplierId) {
  const supplier = await Supplier.findOne({
    _id: toObjectId(supplierId),
    ...activeSupplierFilter(orgId),
  }).lean();
  if (!supplier) throw notFound();
  return { supplier: serializeSupplier(supplier) };
}

export async function createSupplier(orgId, input) {
  let supplierId;
  await withTransaction(async (session) => {
    const organization = await lockOrganization(orgId, session);
    const supplierLimit = getInventoryLimits(organization.plan).suppliers;
    const activeCount = await Supplier.countDocuments(activeSupplierFilter(orgId))
      .session(session);
    if (supplierLimit !== null && activeCount >= supplierLimit) {
      throw new AppError(
        403,
        "PLAN_LIMIT_REACHED",
        `Your ${organization.plan} plan allows ${supplierLimit} active suppliers`,
        { resource: "suppliers", limit: supplierLimit }
      );
    }

    const [supplier] = await Supplier.create(
      [{ ...input, orgId: toObjectId(orgId) }],
      { session }
    );
    supplierId = supplier._id;
  });
  return getSupplier(orgId, supplierId);
}

export async function updateSupplier(orgId, supplierId, input) {
  await withTransaction(async (session) => {
    await lockOrganization(orgId, session);
    const supplier = await Supplier.findOne({
      _id: toObjectId(supplierId),
      ...activeSupplierFilter(orgId),
    }).session(session);
    if (!supplier) throw notFound();

    Object.assign(supplier, input);
    await supplier.save({ session });
  });
  return getSupplier(orgId, supplierId);
}

export async function archiveSupplier(orgId, supplierId) {
  await withTransaction(async (session) => {
    await lockOrganization(orgId, session);
    const supplier = await Supplier.findOne({
      _id: toObjectId(supplierId),
      ...activeSupplierFilter(orgId),
    }).session(session);
    if (!supplier) throw notFound();

    const linkedProduct = await Product.exists({
      orgId: toObjectId(orgId),
      supplierId: supplier._id,
      isActive: true,
      deletedAt: null,
    }).session(session);
    if (linkedProduct) {
      throw new AppError(
        409,
        "SUPPLIER_IN_USE",
        "Reassign active products before archiving this supplier"
      );
    }
    const linkedPurchaseOrder = await PurchaseOrder.exists({
      orgId: toObjectId(orgId),
      supplierId: supplier._id,
      status: { $in: ["draft", "sent", "partially_received"] },
    }).session(session);
    if (linkedPurchaseOrder) {
      throw new AppError(
        409,
        "SUPPLIER_IN_USE",
        "Cancel or complete open purchase orders before archiving this supplier"
      );
    }

    supplier.isActive = false;
    await supplier.save({ session });
  });
  return { supplier: { id: String(supplierId), isActive: false } };
}
