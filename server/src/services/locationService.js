import Location from "../models/Location.js";
import Organization from "../models/Organization.js";
import Product from "../models/Product.js";
import ProductVariant from "../models/ProductVariant.js";
import PurchaseOrder from "../models/PurchaseOrder.js";
import StockLevel from "../models/StockLevel.js";
import { getInventoryLimits } from "../config/inventoryPlans.js";
import { AppError } from "../utils/AppError.js";
import {
  lockOrganization,
  toObjectId,
  withTransaction,
} from "./inventoryCommon.js";

async function initializeLocationStock(orgId, locationId, session) {
  const products = await Product.find({
    orgId,
    isActive: true,
    deletedAt: null,
  }).select("_id hasVariants").session(session).lean();
  const productIds = products.filter((product) => product.hasVariants).map((product) => product._id);
  const variants = productIds.length
    ? await ProductVariant.find({
        orgId,
        productId: { $in: productIds },
        isActive: true,
      }).select("_id productId").session(session).lean()
    : [];
  const stockRows = [
    ...products
      .filter((product) => !product.hasVariants)
      .map((product) => ({ productId: product._id, variantId: null })),
    ...variants.map((variant) => ({ productId: variant.productId, variantId: variant._id })),
  ];

  for (let offset = 0; offset < stockRows.length; offset += 500) {
    const operations = stockRows.slice(offset, offset + 500).map((row) => ({
      updateOne: {
        filter: {
          orgId,
          locationId,
          productId: row.productId,
          variantId: row.variantId,
        },
        update: {
          $setOnInsert: {
            orgId,
            locationId,
            productId: row.productId,
            variantId: row.variantId,
            quantity: 0,
            reorderLevel: null,
            lowAlertOpen: false,
          },
        },
        upsert: true,
      },
    }));
    await StockLevel.bulkWrite(operations, { ordered: true, session });
  }
}

function serializeLocation(location) {
  return {
    id: String(location._id),
    orgId: String(location.orgId),
    name: location.name,
    address: location.address || null,
    isDefault: location.isDefault,
    isActive: location.isActive,
    createdAt: location.createdAt,
    updatedAt: location.updatedAt,
  };
}

async function defaultCandidate(orgId, excludedId, session) {
  return Location.findOne({
    orgId,
    isActive: true,
    isDefault: { $ne: true },
    ...(excludedId ? { _id: { $ne: excludedId } } : {}),
  }).sort({ createdAt: 1, _id: 1 }).session(session);
}

async function normalizeDefaultLocation(orgId, session) {
  const existingDefault = await Location.exists({
    orgId,
    isActive: true,
    isDefault: true,
  }).session(session);
  if (existingDefault) return;

  await Location.updateMany(
    { orgId, isDefault: true },
    { $set: { isDefault: false } },
    { session }
  );
  const firstActive = await Location.findOne({
    orgId,
    isActive: true,
  }).sort({ createdAt: 1, _id: 1 }).session(session);
  if (firstActive) {
    firstActive.isDefault = true;
    await firstActive.save({ session });
  }
}

export async function listLocations(orgId, includeInactive = false) {
  const hasDefault = await Location.exists({
    orgId,
    isActive: true,
    isDefault: true,
  });
  if (!hasDefault) {
    await withTransaction(async (session) => {
      await lockOrganization(orgId, session);
      await normalizeDefaultLocation(orgId, session);
    });
  }

  const [locations, allLocations, organization] = await Promise.all([
    Location.find({ orgId, isActive: true }).sort({ isDefault: -1, name: 1 }).lean(),
    includeInactive
      ? Location.find({ orgId }).sort({ isActive: -1, isDefault: -1, name: 1 }).lean()
      : Promise.resolve(null),
    Organization.findById(orgId).select("plan").lean(),
  ]);
  return {
    locations: locations.map(serializeLocation),
    ...(allLocations ? { allLocations: allLocations.map(serializeLocation) } : {}),
    limits: getInventoryLimits(organization?.plan),
  };
}

export async function createLocation(orgId, input) {
  const locationId = await withTransaction(async (session) => {
    const organization = await lockOrganization(orgId, session);
    await normalizeDefaultLocation(orgId, session);
    const limits = getInventoryLimits(organization.plan);
    const activeCount = await Location.countDocuments({ orgId, isActive: true }).session(session);
    if (activeCount >= limits.locations) {
      throw new AppError(403, "PLAN_LIMIT_REACHED", `Your ${organization.plan} plan allows ${limits.locations} active locations`, {
        resource: "locations",
        limit: limits.locations,
      });
    }

    const isDefault = input.isDefault === true || activeCount === 0;
    if (isDefault) {
      await Location.updateMany(
        { orgId, isDefault: true },
        { $set: { isDefault: false } },
        { session }
      );
    }
    const [location] = await Location.create(
      [{
        orgId,
        name: input.name,
        address: input.address ?? null,
        isDefault,
        isActive: true,
      }],
      { session }
    );
    await initializeLocationStock(orgId, location._id, session);
    return location._id;
  });
  const location = await Location.findOne({ _id: locationId, orgId }).lean();
  return { location: serializeLocation(location), ...(await listLocations(orgId)) };
}

export async function updateLocation(orgId, locationId, input) {
  await withTransaction(async (session) => {
    const organization = await lockOrganization(orgId, session);
    await normalizeDefaultLocation(orgId, session);
    const location = await Location.findOne({ _id: locationId, orgId }).session(session);
    if (!location) throw new AppError(404, "NOT_FOUND", "Location not found");

    const activating = input.isActive === true && !location.isActive;
    if (activating) {
      const limits = getInventoryLimits(organization.plan);
      const activeCount = await Location.countDocuments({ orgId, isActive: true }).session(session);
      if (activeCount >= limits.locations) {
        throw new AppError(403, "PLAN_LIMIT_REACHED", `Your ${organization.plan} plan allows ${limits.locations} active locations`, {
          resource: "locations",
          limit: limits.locations,
        });
      }
      location.isActive = true;
      await initializeLocationStock(orgId, location._id, session);
    }

    const deactivating = input.isActive === false && location.isActive;
    if (deactivating) {
      const linkedPurchaseOrder = await PurchaseOrder.exists({
        orgId: toObjectId(orgId),
        locationId: location._id,
        status: { $in: ["draft", "sent", "partially_received"] },
      }).session(session);
      if (linkedPurchaseOrder) {
        throw new AppError(
          409,
          "LOCATION_IN_PURCHASE_ORDER",
          "Cancel open purchase orders before deactivating this location"
        );
      }
      const hasStock = await StockLevel.exists({
        orgId,
        locationId: location._id,
        quantity: { $gt: 0 },
      }).session(session);
      if (hasStock) {
        throw new AppError(409, "LOCATION_HAS_STOCK", "Transfer or reconcile stock before deactivating this location");
      }
      const activeCount = await Location.countDocuments({ orgId, isActive: true }).session(session);
      if (activeCount <= 1) {
        throw new AppError(409, "LAST_ACTIVE_LOCATION", "An organization must keep one active location");
      }
      location.isActive = false;
    }

    if (input.name !== undefined) location.name = input.name;
    if (Object.hasOwn(input, "address")) location.address = input.address;

    const needsNewDefault =
      (deactivating && location.isDefault) ||
      (input.isDefault === false && location.isDefault);
    if (needsNewDefault) {
      const candidate = await defaultCandidate(orgId, location._id, session);
      if (!candidate) {
        throw new AppError(409, "DEFAULT_LOCATION_REQUIRED", "An active default location is required");
      }
      location.isDefault = false;
      await location.save({ session });
      candidate.isDefault = true;
      await candidate.save({ session });
    } else if (input.isDefault === true) {
      if (!location.isActive) {
        throw new AppError(400, "INACTIVE_DEFAULT_LOCATION", "Only an active location can be the default");
      }
      await Location.updateMany(
        { orgId, _id: { $ne: location._id }, isDefault: true },
        { $set: { isDefault: false } },
        { session }
      );
      location.isDefault = true;
    } else if (activating) {
      const existingDefault = await Location.exists({
        orgId,
        isActive: true,
        isDefault: true,
        _id: { $ne: location._id },
      }).session(session);
      if (!existingDefault) location.isDefault = true;
    }

    await location.save({ session });
  });
  const location = await Location.findOne({ _id: locationId, orgId }).lean();
  return { location: serializeLocation(location), ...(await listLocations(orgId)) };
}
