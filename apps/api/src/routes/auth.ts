import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Login, Signup } from "@notify-hub/shared";
import { dummyHash, hashPassword, verifyPassword } from "../security/password";
import { bearerToken, generateToken, sha256Hex } from "../security/tokens";
import type { UserRow } from "../db/rows";

const SESSION_DAYS = 30;
export const COOKIE = "nh_session";

/**
 * preHandler: authenticates by `Authorization: Bearer nh_ses_...` (mobile / scripts) or the httpOnly
 * session cookie (web). Cookie-authenticated writes must also carry `X-Requested-With`, a header
 * cross-site forms cannot set, which closes CSRF on top of SameSite=Lax.
 */
export async function authenticate(req: FastifyRequest, reply: FastifyReply) {
  const { db } = req.server.deps;
  const bearer = bearerToken(req.headers.authorization);
  const cookieToken = req.cookies[COOKIE];
  const token = bearer ?? cookieToken;
  if (!token || !token.startsWith("nh_ses_")) return reply.code(401).send({ error: "unauthorized" });

  if (!bearer && !["GET", "HEAD", "OPTIONS"].includes(req.method) && !req.headers["x-requested-with"]) {
    return reply.code(403).send({ error: "csrf" });
  }

  const [row] = await db.query<{ id: string; email: string; name: string | null; session_id: string }>(
    `SELECT u.id, u.email, u.name, s.id AS session_id FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256Hex(token)],
  );
  if (!row) return reply.code(401).send({ error: "unauthorized" });
  req.user = { id: row.id, email: row.email, name: row.name };
  // Best-effort activity stamp; never block the request on it.
  void db.query("UPDATE sessions SET last_used_at = now() WHERE id = $1", [row.session_id]).catch(() => {});
}

export async function authRoutes(app: FastifyInstance) {
  const { db, limiter, config } = app.deps;
  const secure = config.NODE_ENV === "production";

  async function startSession(req: FastifyRequest, reply: FastifyReply, userId: string) {
    const token = generateToken("nh_ses");
    await db.query(
      `INSERT INTO sessions (user_id, token_hash, user_agent, expires_at)
       VALUES ($1,$2,$3, now() + make_interval(days => $4))`,
      [userId, sha256Hex(token), String(req.headers["user-agent"] ?? "").slice(0, 200) || null, SESSION_DAYS],
    );
    reply.setCookie(COOKIE, token, {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_DAYS * 86400,
    });
    // Native clients have no cookie jar: they opt in to receiving the token in the body.
    return req.headers["x-client"] === "mobile" ? { token } : {};
  }

  app.post("/v1/auth/signup", async (req, reply) => {
    if (!config.ALLOW_SIGNUP) return reply.code(403).send({ error: "signup_disabled" });
    const rl = await limiter.hit(`signup:${req.ip}`, 10, 3600);
    if (!rl.allowed) return reply.code(429).header("retry-after", rl.retryAfterSec).send({ error: "rate_limited" });

    const body = Signup.parse(req.body);
    const hash = await hashPassword(body.password);
    const rows = await db.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3)
       ON CONFLICT (lower(email)) DO NOTHING RETURNING id`,
      [body.email, body.name ?? null, hash],
    );
    // Same response whether or not the email existed would be ideal; a 409 is the pragmatic trade-off here.
    if (!rows[0]) return reply.code(409).send({ error: "email_taken" });
    const extra = await startSession(req, reply, rows[0].id);
    return reply.code(201).send({ user: { id: rows[0].id, email: body.email, name: body.name ?? null }, ...extra });
  });

  app.post("/v1/auth/login", async (req, reply) => {
    const body = Login.parse(req.body);
    const rl = await limiter.hit(`login:${req.ip}:${body.email}`, 10, 900);
    if (!rl.allowed) return reply.code(429).header("retry-after", rl.retryAfterSec).send({ error: "rate_limited" });

    const [user] = await db.query<UserRow>("SELECT * FROM users WHERE lower(email) = lower($1)", [body.email]);
    const ok = await verifyPassword(body.password, user?.password_hash ?? (await dummyHash()));
    if (!user || !ok) return reply.code(401).send({ error: "invalid_credentials" });
    const extra = await startSession(req, reply, user.id);
    return { user: { id: user.id, email: user.email, name: user.name }, ...extra };
  });

  app.post("/v1/auth/logout", { preHandler: authenticate }, async (req, reply) => {
    const token = bearerToken(req.headers.authorization) ?? req.cookies[COOKIE]!;
    await db.query("DELETE FROM sessions WHERE token_hash = $1", [sha256Hex(token)]);
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/v1/auth/me", { preHandler: authenticate }, async (req) => ({ user: req.user }));
}
