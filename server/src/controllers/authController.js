import { getConfig } from "../config/env.js";
import User from "../models/User.js";
import Membership from "../models/Membership.js";
import {
  login,
  logout,
  register,
  rotateRefreshToken,
  switchOrganization,
} from "../services/authService.js";
import { AppError } from "../utils/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const refreshCookieName = "smartstock_refresh";
const refreshCookiePath = "/api/auth";

function setRefreshCookie(res, token) {
  const { production } = getConfig();
  res.cookie(refreshCookieName, token, {
    httpOnly: true,
    secure: production,
    sameSite: "lax",
    path: refreshCookiePath,
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
}

function clearRefreshCookie(res) {
  const { production } = getConfig();
  res.clearCookie(refreshCookieName, {
    httpOnly: true,
    secure: production,
    sameSite: "lax",
    path: refreshCookiePath,
  });
}

function sendAuthResponse(res, result, status = 200) {
  setRefreshCookie(res, result.refreshToken);
  return res.status(status).json({
    accessToken: result.accessToken,
    user: result.user,
    organization: result.organization,
  });
}

export const registerController = asyncHandler(async (req, res) => {
  const result = await register(req.body);
  return sendAuthResponse(res, result, 201);
});

export const loginController = asyncHandler(async (req, res) => {
  const result = await login(req.body);
  return sendAuthResponse(res, result);
});

export const refreshController = asyncHandler(async (req, res) => {
  const result = await rotateRefreshToken(req.cookies?.[refreshCookieName]);
  return sendAuthResponse(res, result);
});

export const logoutController = asyncHandler(async (req, res) => {
  await logout(req.cookies?.[refreshCookieName]);
  clearRefreshCookie(res);
  return res.status(204).end();
});

export const switchOrganizationController = asyncHandler(async (req, res) => {
  const result = await switchOrganization(
    req.auth.userId,
    req.auth.orgId,
    req.body.orgId,
    req.cookies?.[refreshCookieName]
  );
  return sendAuthResponse(res, result);
});

export const meController = asyncHandler(async (req, res) => {
  const user = await User.findById(req.auth.userId)
    .select("name email lastActiveOrgId createdAt")
    .lean();
  if (!user) throw new AppError(401, "UNAUTHORIZED", "Authentication is required");

  const memberships = await Membership.find({ userId: user._id })
    .populate("orgId", "shopName plan planStatus")
    .lean();

  return res.json({
    user: {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      createdAt: user.createdAt,
    },
    activeOrganizationId: req.auth.orgId,
    organizations: memberships
      .filter((membership) => membership.orgId)
      .map((membership) => ({
        id: membership.orgId._id.toString(),
        shopName: membership.orgId.shopName,
        plan: membership.orgId.plan,
        planStatus: membership.orgId.planStatus,
        role: membership.role,
        status: membership.status,
      })),
  });
});
