import crypto from "node:crypto";
import { buildApp, type AppDeps } from "../src/app";
import { loadConfig } from "../src/config";
import { createDb } from "../src/db/client";
import { migrate } from "../src/db/migrate";
import type { DeviceRow } from "../src/db/rows";
import { deliverNotification } from "../src/delivery/deliver";
import { MemoryQueue } from "../src/delivery/queue";
import type { PushMessage, PushSender, SendOutcome } from "../src/delivery/types";
import { createVault } from "../src/security/crypto";
import { MemoryRateLimiter, type RateLimiter } from "../src/security/ratelimit";

export class FakeSender implements PushSender {
  sent: { device: DeviceRow; msg: PushMessage }[] = [];
  outcome: SendOutcome | ((d: DeviceRow) => SendOutcome) = "sent";
  async send(device: DeviceRow, msg: PushMessage): Promise<SendOutcome> {
    const o = typeof this.outcome === "function" ? this.outcome(device) : this.outcome;
    if (o === "sent") this.sent.push({ device, msg });
    return o;
  }
}

export async function makeApp(overrides: Record<string, string> = {}) {
  const config = loadConfig({
    NODE_ENV: "test",
    // Default: Postgres-in-WASM, no setup. Set TEST_DATABASE_URL=postgres://…/notifyhub_test to run the same suite on real Postgres.
    DATABASE_URL: process.env.TEST_DATABASE_URL ?? "pglite://memory",
    DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString("base64"),
    PUBLIC_API_URL: "http://api.test",
    VAPID_PUBLIC_KEY: "pub",
    ...overrides,
  });
  const db = createDb(config.DATABASE_URL);
  await migrate(db);
  if (db.kind === "pg") {
    // Running against a real Postgres (TEST_DATABASE_URL). Wipe app data, but only ever on a DB that is clearly a test DB.
    if (!/\/[^/?]*test[^/?]*(\?|$)/i.test(config.DATABASE_URL)) throw new Error("refusing to truncate: database name must contain 'test'");
    await db.exec("TRUNCATE users CASCADE");
  }
  const vault = createVault(config.DATA_ENCRYPTION_KEY);
  const queue = new MemoryQueue(5);
  // Tests share one client IP and create many accounts: exempt signup from the (separately tested) limit.
  const real = new MemoryRateLimiter();
  const limiter: RateLimiter = {
    hit: (k, l, w) => (k.startsWith("signup:") && !overrides.STRICT_SIGNUP ? Promise.resolve({ allowed: true, remaining: l, retryAfterSec: 1 }) : real.hit(k, l, w)),
    peek: (k, l) => real.peek(k, l),
    close: () => real.close(),
  };
  const fcm = new FakeSender();
  const webpush = new FakeSender();
  const deps: AppDeps = { config, db, vault, queue, limiter, senders: { fcm, webpush }, sites: {} };
  queue.start((job) => deliverNotification(deps, job.notificationId));
  const app = await buildApp(deps, { logger: false });
  return {
    app,
    deps,
    fcm,
    webpush,
    async close() {
      await app.close();
      await queue.close();
      await db.close();
    },
  };
}

export type TestCtx = Awaited<ReturnType<typeof makeApp>>;

let n = 0;
/** Create a user and return a bearer-auth header set. */
export async function signup(ctx: TestCtx, email = `user${++n}@example.com`) {
  const res = await ctx.app.inject({
    method: "POST",
    url: "/v1/auth/signup",
    headers: { "x-client": "mobile" },
    payload: { email, password: "correct horse battery" },
  });
  if (res.statusCode !== 201) throw new Error(`signup failed ${res.statusCode} ${res.body}`);
  const body = res.json() as { token: string; user: { id: string } };
  return { userId: body.user.id, headers: { authorization: `Bearer ${body.token}` } as Record<string, string>, email };
}

export async function createSource(
  ctx: TestCtx,
  headers: Record<string, string>,
  payload: Record<string, unknown> = { type: "generic", name: "My script" },
) {
  const res = await ctx.app.inject({ method: "POST", url: "/v1/sources", headers, payload });
  if (res.statusCode !== 201) throw new Error(`create source failed ${res.statusCode} ${res.body}`);
  return res.json() as {
    source: { id: string };
    secrets: { token: string | null; secret: string; ingestUrl: string | null };
  };
}
