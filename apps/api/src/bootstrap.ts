import { loadConfig, type Config } from "./config";
import { createDb } from "./db/client";
import { migrate } from "./db/migrate";
import { deliverNotification } from "./delivery/deliver";
import { createSenders } from "./delivery";
import { createQueue } from "./delivery/queue";
import { createVault } from "./security/crypto";
import { createRateLimiter } from "./security/ratelimit";
import { createSites } from "./sites";
import type { AppDeps } from "./app";

export async function createDeps(config: Config = loadConfig(), log: (m: string) => void = console.log): Promise<AppDeps> {
  const db = createDb(config.DATABASE_URL);
  await migrate(db, log);
  const vault = createVault(config.DATA_ENCRYPTION_KEY);
  const queue = createQueue(config.REDIS_URL);
  const limiter = createRateLimiter(config.REDIS_URL);
  const senders = createSenders(config, log);
  const sites = createSites(config, log);
  if (!config.REDIS_URL) log("REDIS_URL not set: using in-memory queue + rate limiter (single process only)");
  queue.start((job) => deliverNotification({ db, vault, senders, log }, job.notificationId));
  return { config, db, vault, queue, limiter, senders, sites };
}

export async function closeDeps(d: AppDeps) {
  await d.queue.close();
  await d.limiter.close();
  await d.db.close();
}
