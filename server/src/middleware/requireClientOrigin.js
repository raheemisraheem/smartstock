import { getConfig } from "../config/env.js";
import { AppError } from "../utils/AppError.js";

export function requireClientOrigin(req, res, next) {
  if (req.get("origin") !== getConfig().clientUrl) {
    throw new AppError(403, "ORIGIN_NOT_ALLOWED", "Request origin is not allowed");
  }
  return next();
}
