import { AppError } from "../utils/AppError.js";

export function validateBody(schema) {
  return function validateRequestBody(req, res, next) {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return next(
        new AppError(400, "VALIDATION_ERROR", "Request body is invalid")
      );
    }
    req.body = result.data;
    return next();
  };
}

function validateTarget(schema, target, validatedKey) {
  return function validateRequestTarget(req, res, next) {
    const result = schema.safeParse(req[target]);
    if (!result.success) {
      return next(
        new AppError(400, "VALIDATION_ERROR", `${target} are invalid`)
      );
    }
    req[validatedKey] = result.data;
    return next();
  };
}

export function validateQuery(schema) {
  return validateTarget(schema, "query", "validatedQuery");
}

export function validateParams(schema) {
  return validateTarget(schema, "params", "validatedParams");
}
