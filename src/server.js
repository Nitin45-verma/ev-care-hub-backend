import { createApp } from "./app.js";
import { connectDb } from "./config/db.js";
import { env } from "./config/env.js";
import { startHoldReleaseJob } from "./jobs/holdReleaseJob.js";
import mongoose from "mongoose";

const app = createApp();

let server;
let stopHoldReleaseJob;

try {
  await connectDb();
  stopHoldReleaseJob = startHoldReleaseJob();
  server = app.listen(env.PORT, () => {
    console.log(`API listening on port ${env.PORT} (${env.NODE_ENV})`);
  });
} catch (error) {
  console.error(`Failed to start server: ${error.message}`);
  process.exit(1);
}

async function shutdown(signal) {
  console.log(`Received ${signal}, closing server`);
  if (stopHoldReleaseJob) {
    stopHoldReleaseJob();
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await mongoose.disconnect();
  process.exit(0);
}

process.on("SIGINT", () => {
  shutdown("SIGINT").catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
});

process.on("SIGTERM", () => {
  shutdown("SIGTERM").catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
});
