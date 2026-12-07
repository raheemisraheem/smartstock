import Membership from "../models/Membership.js";
import { AppError } from "../utils/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { verifyAccessToken } from "../utils/tokens.js";

export const authenticate = asyncHandler(async (req, res, next) => {
  const [scheme, token] = (req.get("authorization") || "").split(" ");
  if (scheme !== "Bearer" || !token) {
    throw new AppError(401, "UNAUTHORIZED", "Authentication is required");
  }

  let claims;
  try {
    claims = verifyAccessToken(token);
  } catch {
    throw new AppError(401, "UNAUTHORIZED", "Authentication is required");
  }

  if (typeof claims.sub !== "string" || typeof claims.orgId !== "string") {
    throw new AppError(401, "UNAUTHORIZED", "Authentication is required");
  }

  const membership = await Membership.findOne({
    userId: claims.sub,
    orgId: claims.orgId,
    status: "active",
  }).lean();
  if (!membership) {
    throw new AppError(403, "MEMBERSHIP_INACTIVE", "Active organization membership is required");
  }

  req.auth = {
    userId: claims.sub,
    orgId: membership.orgId.toString(),
    role: membership.role,
  };
  return next();
});
