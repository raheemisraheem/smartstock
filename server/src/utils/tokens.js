import { createHash, randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import { getConfig } from "../config/env.js";

export const ACCESS_TOKEN_TTL = "15m";
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function hashRefreshToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function createRefreshToken() {
  return randomBytes(48).toString("base64url");
}

export function createAccessToken(userId, orgId) {
  const { accessSecret } = getConfig();
  return jwt.sign({ orgId: orgId.toString() }, accessSecret, {
    subject: userId.toString(),
    expiresIn: ACCESS_TOKEN_TTL,
    issuer: "smartstock-api",
    audience: "smartstock-client",
    algorithm: "HS256",
  });
}

export function verifyAccessToken(token) {
  const { accessSecret } = getConfig();
  return jwt.verify(token, accessSecret, {
    issuer: "smartstock-api",
    audience: "smartstock-client",
    algorithms: ["HS256"],
  });
}
