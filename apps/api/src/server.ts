import { buildApp } from "./app";
import { closeDeps, createDeps } from "./bootstrap";
import { loadConfig } from "./config";
import { startKeepAlive } from "./workers/keepalive";
import { startPollers } from "./workers/url-monitor";

const config = loadConfig();
const deps = await createDeps(config);
const app = await buildApp(deps);

const stopPollers = config.RUN_WORKERS ? startPollers(deps, (m) => app.log.info(m), 60_000, config.RETENTION_DAYS) : () => {};
const keepAliveUrl = config.KEEP_ALIVE_URL ?? (config.NODE_ENV === "production" && config.PUBLIC_API_URL.startsWith("https://") ? config.PUBLIC_API_URL : undefined);
const stopKeepAlive = config.KEEP_ALIVE && config.RUN_WORKERS && keepAliveUrl ? startKeepAlive(keepAliveUrl, (m) => app.log.info(m)) : () => {};

async function shutdown(signal: string) {
  app.log.info(`${signal}: shutting down`);
  stopPollers();
  stopKeepAlive();
  await app.close();
  await closeDeps(deps);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ host: config.HOST, port: config.PORT });
