import { buildApp } from "./app";
import { closeDeps, createDeps } from "./bootstrap";
import { loadConfig } from "./config";
import { startPollers } from "./workers/url-monitor";

const config = loadConfig();
const deps = await createDeps(config);
const app = await buildApp(deps);

const stopPollers = config.RUN_WORKERS ? startPollers(deps, (m) => app.log.info(m)) : () => {};

async function shutdown(signal: string) {
  app.log.info(`${signal}: shutting down`);
  stopPollers();
  await app.close();
  await closeDeps(deps);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ host: config.HOST, port: config.PORT });
