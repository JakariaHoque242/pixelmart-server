import { createApp } from "./app.js";
import { env } from "./config/env.js";

async function start() {
  try {
    const app = await createApp();
    app.listen(env.port, () => {
      console.log(`🚀 PixelMart API Server running on http://localhost:${env.port}`);
      console.log(`🔐 Better Auth endpoints mounted at http://localhost:${env.port}/api/auth`);
    });
  } catch (err) {
    console.error("❌ Failed to start PixelMart server:", err);
    process.exit(1);
  }
}

start();
