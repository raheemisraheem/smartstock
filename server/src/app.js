import cors from "cors";
import express from "express";
import helmet from "helmet";
import mongoose from "mongoose";
import cookieParser from "cookie-parser";
import { getConfig } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { globalRateLimit } from "./middleware/rateLimits.js";
import authRoutes from "./routes/authRoutes.js";
import organizationRoutes from "./routes/organizationRoutes.js";
import inventoryRoutes from "./routes/inventoryRoutes.js";
import stockRoutes from "./routes/stockRoutes.js";
import supplierRoutes from "./routes/supplierRoutes.js";
import purchaseOrderRoutes from "./routes/purchaseOrderRoutes.js";

export function createApp() {
  const config = getConfig();
  const app = express();

  if (config.production) app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: config.clientUrl,
      credentials: true,
    })
  );
  app.use(express.json({ limit: "20kb" }));
  app.use(cookieParser());
  app.use(globalRateLimit);

  app.get("/api/health", (req, res) => {
    const connected = mongoose.connection.readyState === 1;
    return res.status(connected ? 200 : 503).json({
      success: connected,
      message: "SmartStock API is running!",
      database: connected ? "Connected" : "Disconnected",
      timestamp: new Date().toISOString(),
    });
  });
  app.use("/api/auth", authRoutes);
  app.use("/api/organizations", organizationRoutes);
  app.use("/api/suppliers", supplierRoutes);
  app.use("/api/purchase-orders", purchaseOrderRoutes);
  app.use("/api", inventoryRoutes);
  app.use("/api/stock", stockRoutes);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
