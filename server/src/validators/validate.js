import { AppError } from "../utils/AppError.js";
import { logQueryValidationFailure } from "../utils/queryDebug.js";

function getQueryFromRequestUrl(req) {
  const requestUrl = new URL(req.url || "/", "http://express.internal");
  const queryParser = req.app.get("query parser fn");
  if (typeof queryParser !== "function") {
    return Object.create(null);
  }
  return queryParser(requestUrl.search.slice(1));
}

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
  return function validateRequestQuery(req, res, next) {
    const parsedQuery = getQueryFromRequestUrl(req);
    const result = schema.safeParse(parsedQuery);
    if (!result.success) {
      logQueryValidationFailure(req, schema, parsedQuery, result.error.issues);
      return next(
        new AppError(400, "VALIDATION_ERROR", "query are invalid")
      );
    }
    req.validatedQuery = result.data;
    return next();
  };
}

export function validateParams(schema) {
  return validateTarget(schema, "params", "validatedParams");
}
