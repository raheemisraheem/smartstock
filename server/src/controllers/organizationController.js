import Organization from "../models/Organization.js";
import { AppError } from "../utils/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const organizationController = asyncHandler(async (req, res) => {
  const organization = await Organization.findOne({
    _id: req.auth.orgId,
  })
    .select("shopName plan planStatus planStartedAt createdAt")
    .lean();

  if (!organization) throw new AppError(404, "NOT_FOUND", "Organization not found");
  return res.json({
    organization: {
      id: organization._id.toString(),
      shopName: organization.shopName,
      plan: organization.plan,
      planStatus: organization.planStatus,
      planStartedAt: organization.planStartedAt,
      createdAt: organization.createdAt,
    },
  });
});
