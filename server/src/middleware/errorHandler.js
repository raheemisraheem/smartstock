import { ZodError } from "zod";
import { AppError } from "../utils/AppError.js";

export function notFoundHandler(req, res, next) {
  next(new AppError(404, "NOT_FOUND", "Route not found"));
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  let status = error instanceof AppError ? error.status : 500;
  let code = error instanceof AppError ? error.code : "INTERNAL_SERVER_ERROR";
  let message =
    error instanceof AppError ? error.message : "An unexpected error occurred";

  if (error instanceof ZodError) {
    status = 400;
    code = "VALIDATION_ERROR";
    message = "Request is invalid";
  } else if (error?.type === "entity.parse.failed") {
    status = 400;
    code = "INVALID_JSON";
    message = "Request body must contain valid JSON";
  } else if (error?.code === 11000) {
    status = 409;
    code = "CONFLICT";
    message = "A record with these details already exists";
  }

  if (process.env.NODE_ENV !== "production" && status === 500) {
    console.error(error);
  }

  const response = { error: { code, message } };
  if (error instanceof AppError && error.details) {
    response.error.details = error.details;
  }
  return res.status(status).json(response);
}
