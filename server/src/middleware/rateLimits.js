import rateLimit from "express-rate-limit";
import { MongoRateLimitStore } from "../utils/MongoRateLimitStore.js";

export const globalRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  store: new MongoRateLimitStore("global"),
  skip: (req) =>
    process.env.NODE_ENV === "test" || req.path === "/api/health",
});

export const authRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  store: new MongoRateLimitStore("auth"),
  skip: () => process.env.NODE_ENV === "test",
});
