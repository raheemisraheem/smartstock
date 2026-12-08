import { createApp } from "../server/src/app.js";
import { connectDatabase } from "../server/src/config/database.js";
import {
  attachQueryDebugContext,
  captureQueryDebugSnapshot,
  logQueryRestoreFailure,
} from "../server/src/utils/queryDebug.js";
import { restoreApiPath } from "../server/src/utils/vercelRouting.js";

const app = createApp();

export default async function handler(req, res) {
  const before = captureQueryDebugSnapshot(req);
  let routingResult = "invalid_metadata";
  try {
    routingResult = restoreApiPath(req);
  } catch {
    routingResult = "invalid_metadata";
  }
  const after = captureQueryDebugSnapshot(req);
  const restoreSucceeded = routingResult === "restored";
  attachQueryDebugContext(req, {
    before,
    after,
    restoreSucceeded,
    routingResult,
  });
  if (routingResult === "invalid_metadata") {
    logQueryRestoreFailure(before, after, routingResult);
    return res.status(400).json({
      error: {
        code: "INVALID_ROUTING_METADATA",
        message: "Request routing metadata is invalid",
      },
    });
  }

  try {
    await connectDatabase();
  } catch (error) {
    console.error("Vercel API database connection failed", {
      name: error?.name,
      code: error?.code,
    });
    if (req.url?.split("?")[0] === "/api/health") {
      return app(req, res);
    }
    return res.status(503).json({
      error: {
        code: "DATABASE_UNAVAILABLE",
        message: "Service temporarily unavailable",
      },
    });
  }

  return app(req, res);
}
