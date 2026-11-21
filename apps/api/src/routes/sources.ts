import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CreateSource, SiteCredentials, SiteLoginConfig, UrlMonitorConfig, type SourceDto } from "@notify-hub/shared";
import type { SourceRow } from "../db/rows";
import { SiteLoginError } from "../sites/types";
import { sessionCache } from "../workers/sites";
import { assertPublicHttpUrl, SsrfError } from "../security/ssrf";
import { generateSecret, generateToken, sha256Hex } from "../security/tokens";
import { authenticate } from "./auth";

const MAX_SOURCES_PER_USER = 50;
const Uuid = z.string().uuid();

export const toSourceDto = (s: SourceRow): SourceDto => ({
  id: s.id,
  type: s.type,
  name: s.name,
  config: s.config,
  disabled: s.disabled,
  createdAt: s.created_at.toISOString(),
  lastSeenAt: s.last_seen_at?.toISOString() ?? null,
  status: typeof (s.state as { status?: unknown })?.status === "string" ? ((s.state as { status: string }).status) : null,
});

/** Verifying a login hits the real site: cap it so the hub can't be used to guess someone's password. */
const VERIFY_LIMIT = 5;
const VERIFY_WINDOW_SEC = 3600;

export async function sourceRoutes(app: FastifyInstance) {
  const { db, vault, config, limiter, sites } = app.deps;

  /** Checks a site login against the real site. Returns the live session, or an error code for the client. */
  async function verifySiteLogin(userId: string, site: SiteLoginConfig["site"], creds: SiteCredentials) {
    const adapter = sites[site];
    if (!adapter) return { error: "site_unavailable" as const };
    const rl = await limiter.hit(`site-verify:${userId}`, VERIFY_LIMIT, VERIFY_WINDOW_SEC);
    if (!rl.allowed) return { error: "too_many_attempts" as const, retryAfterSec: rl.retryAfterSec };
    try {
      return { session: await adapter.login(creds) };
    } catch (e) {
      if (e instanceof SiteLoginError) return { error: "login_failed" as const };
      app.log.warn(`site ${site} login unavailable`); // never log the error object: keep credentials out of logs
      return { error: "site_unreachable" as const };
    }
  }
  const ingestUrl = (id: string) => `${config.PUBLIC_API_URL}/v1/ingest/${id}`;
  // Provider-signed connectors never use the bearer token, so don't hand one out for them.
  const secretsFor = (type: SourceRow["type"], id: string, token: string, secret: string) => ({
    token: ["generic", "gmail"].includes(type) ? token : null,
    secret,
    ingestUrl: type === "url-monitor" ? null : ingestUrl(id),
  });

  app.get("/v1/sources", { preHandler: authenticate }, async (req) => {
    const rows = await db.query<SourceRow>("SELECT * FROM sources WHERE user_id = $1 ORDER BY created_at DESC", [req.user!.id]);
    return { sources: rows.map(toSourceDto) };
  });

  app.post("/v1/sources", { preHandler: authenticate }, async (req, reply) => {
    const body = CreateSource.parse(req.body);
    const userId = req.user!.id;

    const [{ n }] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM sources WHERE user_id = $1", [userId]);
    if (n! >= MAX_SOURCES_PER_USER) return reply.code(409).send({ error: "too_many_sources" });

    let cfg: Record<string, unknown> = {};
    if (body.type === "url-monitor") {
      const parsed = UrlMonitorConfig.safeParse(body.config);
      if (!parsed.success) return reply.code(400).send({ error: "invalid_config" });
      try {
        assertPublicHttpUrl(parsed.data.url);
      } catch (e) {
        if (e instanceof SsrfError) return reply.code(400).send({ error: "url_not_allowed" });
        throw e;
      }
      cfg = parsed.data;
    }

    if ((body.type === "site-login") !== Boolean(body.credentials)) return reply.code(400).send({ error: "invalid_request" });
    let session: Map<string, string> | undefined;
    if (body.type === "site-login") {
      const parsed = SiteLoginConfig.safeParse(body.config);
      if (!parsed.success) return reply.code(400).send({ error: "invalid_config" });
      const v = await verifySiteLogin(userId, parsed.data.site, body.credentials!);
      if ("error" in v) return reply.code(v.error === "too_many_attempts" ? 429 : 400).send({ error: v.error });
      session = v.session;
      cfg = parsed.data;
    }

    const token = generateToken("nh_src");
    // site-login: the "secret" IS the login, encrypted (AES-256-GCM, bound to this source id). Never returned.
    const secret = body.type === "site-login" ? JSON.stringify(body.credentials) : (body.secret ?? generateSecret());
    const id = crypto.randomUUID(); // known up front: the secret ciphertext is bound to it (AAD)
    const state = body.type === "site-login" ? { status: "Connected, first check soon" } : {};
    const rows = await db.query<SourceRow>(
      `INSERT INTO sources (id, user_id, type, name, token_hash, secret_enc, config, state)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) RETURNING *`,
      [id, userId, body.type, body.name, sha256Hex(token), vault.encrypt(secret, id), JSON.stringify(cfg), JSON.stringify(state)],
    );
    const row = rows[0]!;
    if (session) sessionCache.set(row.id, session);
    if (row.type === "site-login") return reply.code(201).send({ source: toSourceDto(row), secrets: null });
    return reply.code(201).send({ source: toSourceDto(row), secrets: secretsFor(row.type, row.id, token, secret) });
  });

  /** Replace a site-login password (e.g. after it changed). Verified against the site before saving. */
  app.post("/v1/sources/:id/credentials", { preHandler: authenticate }, async (req, reply) => {
    const id = Uuid.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: "not_found" });
    const creds = SiteCredentials.parse(req.body);
    const [src] = await db.query<SourceRow>("SELECT * FROM sources WHERE id = $1 AND user_id = $2 AND type = 'site-login'", [id.data, req.user!.id]);
    if (!src) return reply.code(404).send({ error: "not_found" });
    const cfg = SiteLoginConfig.parse(src.config);
    const v = await verifySiteLogin(req.user!.id, cfg.site, creds);
    if ("error" in v) return reply.code(v.error === "too_many_attempts" ? 429 : 400).send({ error: v.error });
    const rows = await db.query<SourceRow>(
      `UPDATE sources SET secret_enc = $1, state = $2::jsonb, last_polled_at = NULL WHERE id = $3 RETURNING *`,
      [vault.encrypt(JSON.stringify(creds), src.id), JSON.stringify({ status: "Login updated, first check soon" }), src.id],
    );
    sessionCache.set(src.id, v.session);
    return { source: toSourceDto(rows[0]!) };
  });

  app.patch("/v1/sources/:id", { preHandler: authenticate }, async (req, reply) => {
    const id = Uuid.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: "not_found" });
    const body = z.strictObject({ name: z.string().trim().min(1).max(60).optional(), disabled: z.boolean().optional() }).parse(req.body);
    const rows = await db.query<SourceRow>(
      `UPDATE sources SET name = COALESCE($3, name), disabled = COALESCE($4, disabled)
       WHERE id = $1 AND user_id = $2 RETURNING *`,
      [id.data, req.user!.id, body.name ?? null, body.disabled ?? null],
    );
    return rows[0] ? { source: toSourceDto(rows[0]) } : reply.code(404).send({ error: "not_found" });
  });

  /** New bearer token (and optionally a new secret). The old values stop working immediately. */
  app.post("/v1/sources/:id/rotate", { preHandler: authenticate }, async (req, reply) => {
    const id = Uuid.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: "not_found" });
    const { rotateSecret } = z.strictObject({ rotateSecret: z.boolean().default(false) }).parse(req.body ?? {});
    const [src] = await db.query<SourceRow>("SELECT * FROM sources WHERE id = $1 AND user_id = $2", [id.data, req.user!.id]);
    if (!src) return reply.code(404).send({ error: "not_found" });
    // Its "secret" is the encrypted site login: rotating would hand it back in plaintext.
    if (src.type === "site-login") return reply.code(400).send({ error: "not_rotatable" });

    const token = generateToken("nh_src");
    const secret = rotateSecret ? generateSecret() : vault.decrypt(src.secret_enc, src.id);
    await db.query("UPDATE sources SET token_hash = $1, secret_enc = $2 WHERE id = $3", [
      sha256Hex(token),
      vault.encrypt(secret, src.id),
      src.id,
    ]);
    return { secrets: secretsFor(src.type, src.id, token, secret) };
  });

  app.delete("/v1/sources/:id", { preHandler: authenticate }, async (req, reply) => {
    const id = Uuid.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: "not_found" });
    const rows = await db.query("DELETE FROM sources WHERE id = $1 AND user_id = $2 RETURNING id", [id.data, req.user!.id]);
    sessionCache.delete(id.data); // encrypted login went with the row; drop the live session too
    return rows[0] ? { ok: true } : reply.code(404).send({ error: "not_found" });
  });
}
