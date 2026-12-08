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
  let restoreSucceeded = false;
  try {
    restoreSucceeded = restoreApiPath(req);
  } catch {
    restoreSucceeded = false;
  }
  const after = captureQueryDebugSnapshot(req);
  attachQueryDebugContext(req, { before, after, restoreSucceeded });
  if (!restoreSucceeded) {
    logQueryRestoreFailure(before, after);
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
