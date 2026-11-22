/**
 * Standalone worker process: consumes the delivery queue and runs pollers, no HTTP server.
 * Needs Redis (the in-memory queue can't be shared between processes).
 */
import { closeDeps, createDeps } from "./bootstrap";
import { loadConfig } from "./config";
import { startPollers } from "./workers/url-monitor";

const config = loadConfig();
if (!config.REDIS_URL) {
  console.error("worker requires REDIS_URL (the in-memory queue only works inside the API process)");
  process.exit(1);
}
const deps = await createDeps(config);
const stop = startPollers(deps, console.log, 60_000, config.RETENTION_DAYS);
console.log("worker running");

async function shutdown() {
  stop();
  await closeDeps(deps);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
