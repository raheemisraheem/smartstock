import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import User from "../models/User.js";
import Organization from "../models/Organization.js";
import Membership from "../models/Membership.js";
import Location from "../models/Location.js";
import RefreshToken from "../models/RefreshToken.js";
import { AppError } from "../utils/AppError.js";
import {
  createAccessToken,
  createRefreshToken,
  hashRefreshToken,
  REFRESH_TOKEN_TTL_MS,
} from "../utils/tokens.js";

function safeUser(user) {
  return { id: user._id.toString(), name: user.name, email: user.email };
}

function tokenPair(userId, orgId) {
  const rawToken = createRefreshToken();
  const tokenHash = hashRefreshToken(rawToken);
  return {
    accessToken: createAccessToken(userId, orgId),
    refreshToken: rawToken,
    refreshTokenRecord: {
      userId,
      orgId,
      tokenHash,
      familyId: randomUUID(),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
    },
  };
}

async function saveRefreshRecord(pair, session) {
  await RefreshToken.create([pair.refreshTokenRecord], { session });
}

function authResult(user, organization, pair) {
  return {
    accessToken: pair.accessToken,
    user: safeUser(user),
    organization: {
      id: organization._id.toString(),
      shopName: organization.shopName,
      role: "owner",
    },
    refreshToken: pair.refreshToken,
  };
}

export async function register(input) {
  const session = await mongoose.startSession();
  let result;

  try {
    await session.withTransaction(async () => {
      const existing = await User.exists({ email: input.email }).session(session);
      if (existing) {
        throw new AppError(409, "EMAIL_IN_USE", "An account with this email already exists");
      }

      const passwordHash = await bcrypt.hash(input.password, 12);
      const [user] = await User.create(
        [{ name: input.name, email: input.email, passwordHash }],
        { session }
      );
      const [organization] = await Organization.create(
        [{ shopName: input.shopName, ownerUserId: user._id }],
        { session }
      );
      await Membership.create(
        [{ userId: user._id, orgId: organization._id, role: "owner", status: "active" }],
        { session }
      );
      await Location.create(
        [{ orgId: organization._id, name: "Main location", isDefault: true, isActive: true }],
        { session }
      );

      user.lastActiveOrgId = organization._id;
      await user.save({ session });

      const pair = tokenPair(user._id, organization._id);
      await saveRefreshRecord(pair, session);
      result = authResult(user, organization, pair);
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw new AppError(409, "EMAIL_IN_USE", "An account with this email already exists");
    }
    throw error;
  } finally {
    await session.endSession();
  }

  return result;
}

export async function login({ email, password, orgId }) {
  const user = await User.findOne({ email }).select("+passwordHash");
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
  }

  const memberships = await Membership.find({ userId: user._id, status: "active" })
    .populate("orgId", "shopName")
    .lean();
  if (memberships.length === 0) {
    throw new AppError(403, "NO_ACTIVE_ORGANIZATION", "No active organization is available");
  }

  let membership;
  if (orgId) {
    membership = memberships.find((item) => item.orgId?._id.toString() === orgId);
    if (!membership) {
      throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "Organization access denied");
    }
  } else {
    membership =
      memberships.find((item) => item.orgId?._id.toString() === user.lastActiveOrgId?.toString()) ||
      (memberships.length === 1 ? memberships[0] : null);
    if (!membership) {
      throw new AppError(409, "ORGANIZATION_SELECTION_REQUIRED", "Select an organization", {
        organizations: memberships.map((item) => ({
          id: item.orgId._id.toString(),
          shopName: item.orgId.shopName,
          role: item.role,
        })),
      });
    }
  }

  const organization = membership.orgId;
  user.lastActiveOrgId = organization._id;
  await user.save();

  const pair = tokenPair(user._id, organization._id);
  await RefreshToken.create(pair.refreshTokenRecord);
  return {
    ...authResult(user, organization, pair),
    organization: {
      id: organization._id.toString(),
      shopName: organization.shopName,
      role: membership.role,
    },
  };
}

export async function rotateRefreshToken(rawToken) {
  if (!rawToken) throw new AppError(401, "INVALID_REFRESH_TOKEN", "Refresh token is invalid");

  const session = await mongoose.startSession();
  let outcome;

  try {
    await session.withTransaction(async () => {
      const oldToken = await RefreshToken.findOne({
        tokenHash: hashRefreshToken(rawToken),
      })
        .select("+tokenHash")
        .session(session);

      if (!oldToken) {
        outcome = { error: "invalid" };
        return;
      }

      if (oldToken.revokedAt) {
        const now = new Date();
        await RefreshToken.updateOne(
          { _id: oldToken._id },
          { $set: { reuseDetectedAt: now } },
          { session }
        );
        await RefreshToken.updateMany(
          { familyId: oldToken.familyId, revokedAt: null },
          { $set: { revokedAt: now, reuseDetectedAt: now } },
          { session }
        );
        outcome = { error: "reuse" };
        return;
      }

      if (oldToken.expiresAt <= new Date()) {
        oldToken.revokedAt = new Date();
        await oldToken.save({ session });
        outcome = { error: "expired" };
        return;
      }

      const user = await User.findById(oldToken.userId).session(session);
      const membership = await Membership.findOne({
        userId: oldToken.userId,
        orgId: oldToken.orgId,
        status: "active",
      }).session(session);
      if (!user || !membership) {
        oldToken.revokedAt = new Date();
        await oldToken.save({ session });
        outcome = { error: "invalid" };
        return;
      }

      const pair = tokenPair(user._id, oldToken.orgId);
      oldToken.revokedAt = new Date();
      oldToken.replacedByTokenHash = pair.refreshTokenRecord.tokenHash;
      await oldToken.save({ session });
      await saveRefreshRecord(
        { ...pair, refreshTokenRecord: { ...pair.refreshTokenRecord, familyId: oldToken.familyId } },
        session
      );
      user.lastActiveOrgId = oldToken.orgId;
      await user.save({ session });
      const organization = await Organization.findById(oldToken.orgId).session(session);
      outcome = { user, membership, organization, pair };
    });
  } finally {
    await session.endSession();
  }

  if (outcome?.error) {
    throw new AppError(401, "INVALID_REFRESH_TOKEN", "Refresh token is invalid or expired");
  }
  if (!outcome) {
    throw new AppError(401, "INVALID_REFRESH_TOKEN", "Refresh token is invalid or expired");
  }

  return {
    accessToken: outcome.pair.accessToken,
    refreshToken: outcome.pair.refreshToken,
    user: safeUser(outcome.user),
    organization: {
      id: outcome.organization._id.toString(),
      shopName: outcome.organization.shopName,
      role: outcome.membership.role,
    },
  };
}

export async function logout(rawToken) {
  if (!rawToken) return;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const token = await RefreshToken.findOne({
        tokenHash: hashRefreshToken(rawToken),
      })
        .select("familyId")
        .session(session);
      if (!token) return;

      await RefreshToken.updateMany(
        { familyId: token.familyId, revokedAt: null },
        { $set: { revokedAt: new Date() } },
        { session }
      );
    });
  } finally {
    await session.endSession();
  }
}

export async function switchOrganization(userId, currentOrgId, orgId, currentRefreshToken) {
  if (!currentRefreshToken) {
    throw new AppError(401, "INVALID_REFRESH_TOKEN", "Refresh token is invalid or expired");
  }
  const session = await mongoose.startSession();
  let outcome;
  try {
    await session.withTransaction(async () => {
      const now = new Date();
      const current = await RefreshToken.findOne({
        tokenHash: hashRefreshToken(currentRefreshToken),
        userId,
        orgId: currentOrgId,
        revokedAt: null,
        expiresAt: { $gt: now },
      }).select("+tokenHash").session(session);
      if (!current) {
        throw new AppError(401, "INVALID_REFRESH_TOKEN", "Refresh token is invalid or expired");
      }

      const membership = await Membership.findOne({
        userId,
        orgId,
        status: "active",
      }).session(session);
      if (!membership) {
        throw new AppError(404, "ORGANIZATION_NOT_FOUND", "Organization not found");
      }
      const organization = await Organization.findById(orgId).session(session);
      const user = await User.findById(userId).session(session);
      if (!organization || !user) {
        throw new AppError(404, "ORGANIZATION_NOT_FOUND", "Organization not found");
      }

      const pair = tokenPair(userId, organization._id);
      await RefreshToken.updateMany(
        { familyId: current.familyId, userId, revokedAt: null, _id: { $ne: current._id } },
        { $set: { revokedAt: now } },
        { session }
      );
      current.revokedAt = now;
      current.replacedByTokenHash = pair.refreshTokenRecord.tokenHash;
      await current.save({ session });
      await saveRefreshRecord(pair, session);
      user.lastActiveOrgId = organization._id;
      await user.save({ session });
      outcome = { pair, user, organization, role: membership.role };
    });
  } finally {
    await session.endSession();
  }

  if (!outcome) {
    throw new AppError(401, "INVALID_REFRESH_TOKEN", "Refresh token is invalid or expired");
  }
  return {
    accessToken: outcome.pair.accessToken,
    refreshToken: outcome.pair.refreshToken,
    user: safeUser(outcome.user),
    organization: {
      id: outcome.organization._id.toString(),
      shopName: outcome.organization.shopName,
      role: outcome.role,
    },
  };
}
