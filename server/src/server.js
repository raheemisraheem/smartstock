import { createApp } from "./app.js";
import { connectDatabase } from "./config/database.js";
import { getConfig } from "./config/env.js";

async function startServer() {
  try {
    const config = getConfig();
    await connectDatabase();
    console.log("MongoDB connected successfully!");

    const app = createApp();
    app.listen(config.port, "0.0.0.0", () => {
      console.log(`SmartStock backend listening on port ${config.port}`);
    });
  } catch (error) {
    console.error(`Startup failed: ${error.message}`);
    process.exitCode = 1;
  }
}

startServer();
