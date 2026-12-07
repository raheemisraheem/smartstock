import { AppError } from "../utils/AppError.js";

export function requireTenantParam(paramName = "orgId") {
  return function verifyTenantParameter(req, res, next) {
    if (!req.auth || req.params[paramName] !== req.auth.orgId) {
      return next(new AppError(404, "NOT_FOUND", "Resource not found"));
    }
    return next();
  };
}
