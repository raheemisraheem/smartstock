import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

if (process.env.NODE_ENV !== "test") {
  dotenv.config({ path: fileURLToPath(new URL("../../.env", import.meta.url)) });
}

export function getConfig() {
  const accessSecret = process.env.JWT_ACCESS_SECRET;
  const refreshSecret = process.env.JWT_REFRESH_SECRET;
  const configuredClientUrl =
    process.env.CLIENT_URL ||
    (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : undefined);
  if (!configuredClientUrl) {
    throw new Error("CLIENT_URL is required outside Vercel Preview deployments");
  }
  let clientUrl;
  try {
    const parsedClientUrl = new URL(configuredClientUrl);
    if (
      !["http:", "https:"].includes(parsedClientUrl.protocol) ||
      parsedClientUrl.username ||
      parsedClientUrl.password ||
      parsedClientUrl.pathname !== "/" ||
      parsedClientUrl.search ||
      parsedClientUrl.hash
    ) {
      throw new Error();
    }
    if (process.env.NODE_ENV === "production" && parsedClientUrl.protocol !== "https:") {
      throw new Error();
    }
    clientUrl = parsedClientUrl.origin;
  } catch {
    throw new Error("CLIENT_URL must be a valid browser origin without a path");
  }

  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is required");
  }
  if (!accessSecret || Buffer.byteLength(accessSecret, "utf8") < 32) {
    throw new Error("JWT_ACCESS_SECRET must contain at least 32 random bytes");
  }
  if (!refreshSecret || Buffer.byteLength(refreshSecret, "utf8") < 32) {
    throw new Error("JWT_REFRESH_SECRET must contain at least 32 random bytes");
  }
  if (accessSecret === refreshSecret) {
    throw new Error("JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different");
  }

  return {
    accessSecret,
    refreshSecret,
    port: Number(process.env.PORT) || 5000,
    clientUrl,
    production: process.env.NODE_ENV === "production",
    mongoUri: process.env.MONGODB_URI,
  };
}
