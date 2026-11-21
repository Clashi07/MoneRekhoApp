import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { connectors, PayloadError, type ConnectorCtx } from "../connectors";
import type { SourceRow } from "../db/rows";
import { verifyNotifyHub } from "../security/hmac";
import { bearerToken, safeEqual, sha256Hex } from "../security/tokens";
import { recordNotification } from "../services/notify";

const Uuid = z.string().uuid();
const MAX_EVENTS_PER_REQUEST = 20;
const MAX_FAILURES_PER_MIN = 30;

/**
 * Webhook entry: POST /v1/ingest/:sourceId
 *
 * Every failure before authentication succeeds returns the same bare 401, so callers can't tell
 * "no such source" from "wrong credential". Failed attempts are rate-limited per client IP.
 */
export async function ingestRoutes(app: FastifyInstance) {
  const { db, vault, limiter } = app.deps;

  app.post("/v1/ingest/:sourceId", { bodyLimit: 1_000_000 }, async (req, reply) => {
    // Slow down credential guessing: only FAILED attempts count, so legitimate webhook traffic is never throttled here.
    const failKey = `ingest-fail:${req.ip}`;
    if (await limiter.peek(failKey, MAX_FAILURES_PER_MIN)) return reply.code(429).header("retry-after", 60).send({ error: "rate_limited" });
    const deny = async () => {
      await limiter.hit(failKey, MAX_FAILURES_PER_MIN, 60);
      return reply.code(401).send({ error: "unauthorized" });
    };

    const id = Uuid.safeParse((req.params as { sourceId: string }).sourceId);
    if (!id.success) return deny();
    const [source] = await db.query<SourceRow>("SELECT * FROM sources WHERE id = $1", [id.data]);
    if (!source || source.disabled) return deny();

    const connector = connectors[source.type];
    if (connector.auth === "poll") return reply.code(400).send({ error: "not_ingestable" });

    const rawBody = req.rawBody ?? Buffer.alloc(0);
    const ctx: ConnectorCtx = {
      headers: req.headers,
      rawBody,
      body: req.body ?? {},
      secret: vault.decrypt(source.secret_enc, source.id),
      now: Date.now(),
    };

    let ok = false;
    if (connector.auth === "provider") {
      ok = connector.verify?.(ctx) ?? false;
    } else {
      const bearer = bearerToken(req.headers.authorization);
      ok =
        (!!bearer && safeEqual(sha256Hex(bearer), source.token_hash)) ||
        verifyNotifyHub(ctx.secret, rawBody, req.headers["x-notifyhub-signature"], ctx.now);
    }
    if (!ok) return deny();

    // Authenticated: limit per source so one noisy/compromised hook can't flood the user.
    const rl = await limiter.hit(`ingest:${source.id}`, 120, 60);
    if (!rl.allowed) return reply.code(429).header("retry-after", rl.retryAfterSec).send({ error: "rate_limited" });

    const hs = connector.handshake?.(ctx);
    if (hs) return reply.code(hs.status).send(hs.body);

    let items;
    try {
      items = connector.normalize(ctx);
    } catch (e) {
      if (e instanceof PayloadError) return reply.code(400).send({ error: "invalid_payload" });
      throw e;
    }

    const ids: string[] = [];
    for (const n of items.slice(0, MAX_EVENTS_PER_REQUEST)) {
      const r = await recordNotification(app.deps, source, n);
      if (r) ids.push(r.id);
    }
    await db.query("UPDATE sources SET last_seen_at = now() WHERE id = $1", [source.id]);
    return reply.code(202).send({ accepted: ids.length, duplicates: items.length - ids.length, ids });
  });
}
