import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import { ZodError } from "zod";
import type { Config } from "./config";
import type { Db } from "./db/client";
import type { Senders } from "./delivery/types";
import type { DeliveryQueue } from "./delivery/queue";
import type { RateLimiter } from "./security/ratelimit";
import type { Vault } from "./security/crypto";
import type { SiteRegistry } from "./sites/types";
import { authRoutes } from "./routes/auth";
import { deviceRoutes } from "./routes/devices";
import { ingestRoutes } from "./routes/ingest";
import { notificationRoutes } from "./routes/notifications";
import { ruleRoutes } from "./routes/rules";
import { sourceRoutes } from "./routes/sources";

export type AppDeps = {
  config: Config;
  db: Db;
  vault: Vault;
  queue: DeliveryQueue;
  limiter: RateLimiter;
  senders: Senders;
  sites: SiteRegistry;
};

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: Buffer;
    user?: { id: string; email: string; name: string | null };
  }
  interface FastifyInstance {
    deps: AppDeps;
  }
}

export async function buildApp(deps: AppDeps, opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const { config } = deps;
  const app = Fastify({
    logger: opts.logger ?? config.NODE_ENV !== "test" ? { level: "info", redact: ["req.headers.authorization", "req.headers.cookie"] } : false,
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 64 * 1024,
  });
  app.decorate("deps", deps);

  await app.register(helmet, { contentSecurityPolicy: false }); // JSON API only
  await app.register(cors, {
    origin: [config.WEB_ORIGIN],
    credentials: true,
    allowedHeaders: ["authorization", "content-type", "x-requested-with", "x-client"],
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  });
  await app.register(cookie);

  // Keep the exact bytes: provider signatures (GitHub/Slack) are computed over the raw body.
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => {
    req.rawBody = body as Buffer;
    if ((body as Buffer).length === 0) return done(null, {});
    try {
      done(null, JSON.parse((body as Buffer).toString("utf8")));
    } catch {
      const err = new Error("invalid json") as Error & { statusCode: number };
      err.statusCode = 400;
      done(err, undefined);
    }
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, req, reply) => {
    if (error instanceof ZodError) return reply.code(400).send({ error: "invalid_request" });
    if (error.statusCode && error.statusCode < 500) {
      const code = error.statusCode === 413 ? "payload_too_large" : error.statusCode === 415 ? "unsupported_media_type" : "bad_request";
      return reply.code(error.statusCode).send({ error: code });
    }
    req.log.error({ err: { message: error.message } }, "unhandled");
    return reply.code(500).send({ error: "internal" });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "not_found" }));

  app.get("/health", async () => ({ ok: true }));

  await app.register(authRoutes);
  await app.register(sourceRoutes);
  await app.register(ingestRoutes);
  await app.register(deviceRoutes);
  await app.register(notificationRoutes);
  await app.register(ruleRoutes);
  return app;
}
