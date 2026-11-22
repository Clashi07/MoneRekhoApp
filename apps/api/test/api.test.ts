import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateKeyPair, openJson } from "@notify-hub/crypto";
import { hmacHex, signNotifyHub } from "../src/security/hmac";
import { createSource, makeApp, signup, type TestCtx } from "./helpers";

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await makeApp();
});
afterAll(() => ctx.close());

const ingest = (id: string, token: string | null, payload: unknown, extra: Record<string, string> = {}) =>
  ctx.app.inject({
    method: "POST",
    url: `/v1/ingest/${id}`,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
    payload: typeof payload === "string" ? payload : JSON.stringify(payload),
  });

const inbox = async (headers: Record<string, string>, qs = "") =>
  (await ctx.app.inject({ method: "GET", url: `/v1/notifications${qs}`, headers })).json() as {
    items: { id: string; title: string; body: string; readAt: string | null; sourceName: string }[];
    unread: number;
    nextCursor: string | null;
  };

const registerFcm = (headers: Record<string, string>, token: string, publicKey?: string) =>
  ctx.app.inject({
    method: "POST",
    url: "/v1/devices",
    headers,
    payload: { platform: "android", pushToken: token.padEnd(30, "x"), ...(publicKey ? { publicKey } : {}) },
  });

describe("auth", () => {
  it("signup sets an httpOnly cookie; cookie writes need X-Requested-With (CSRF)", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/v1/auth/signup", payload: { email: "cookie@example.com", password: "correct horse battery" } });
    expect(res.statusCode).toBe(201);
    const set = String(res.headers["set-cookie"]);
    expect(set).toMatch(/nh_session=nh_ses_/);
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=Lax/i);
    expect(res.json()).not.toHaveProperty("token"); // web never gets the token in JS-readable form
    const cookie = { cookie: set.split(";")[0]! };

    expect((await ctx.app.inject({ method: "GET", url: "/v1/auth/me", headers: cookie })).statusCode).toBe(200);
    const noCsrf = await ctx.app.inject({ method: "POST", url: "/v1/sources", headers: cookie, payload: { type: "generic", name: "x" } });
    expect(noCsrf.statusCode).toBe(403);
    const withCsrf = await ctx.app.inject({ method: "POST", url: "/v1/sources", headers: { ...cookie, "x-requested-with": "notify-hub" }, payload: { type: "generic", name: "x" } });
    expect(withCsrf.statusCode).toBe(201);
  });

  it("rejects duplicate emails, weak passwords, wrong credentials; protects routes", async () => {
    const u = await signup(ctx);
    const dup = await ctx.app.inject({ method: "POST", url: "/v1/auth/signup", payload: { email: u.email.toUpperCase(), password: "correct horse battery" } });
    expect(dup.statusCode).toBe(409);
    const weak = await ctx.app.inject({ method: "POST", url: "/v1/auth/signup", payload: { email: "w@example.com", password: "short" } });
    expect(weak.statusCode).toBe(400);
    const bad = await ctx.app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: u.email, password: "wrong password!!" } });
    expect(bad.statusCode).toBe(401);
    const none = await ctx.app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "nobody@example.com", password: "whatever12345" } });
    expect(none.statusCode).toBe(401);
    expect(none.json()).toEqual(bad.json()); // no account enumeration
    for (const [m, url] of [["GET", "/v1/sources"], ["GET", "/v1/notifications"], ["GET", "/v1/devices"], ["GET", "/v1/rules"]] as const) {
      expect((await ctx.app.inject({ method: m, url })).statusCode, url).toBe(401);
    }
    const ok = await ctx.app.inject({ method: "POST", url: "/v1/auth/login", headers: { "x-client": "mobile" }, payload: { email: u.email, password: "correct horse battery" } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().token).toMatch(/^nh_ses_/);
  });

  it("logout invalidates the session", async () => {
    const u = await signup(ctx);
    expect((await ctx.app.inject({ method: "POST", url: "/v1/auth/logout", headers: u.headers })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: "GET", url: "/v1/auth/me", headers: u.headers })).statusCode).toBe(401);
  });
});

describe("generic ingest -> inbox", () => {
  it("stores encrypted, returns decrypted, supports read/unread/delete", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers);
    expect(s.secrets.ingestUrl).toBe(`http://api.test/v1/ingest/${s.source.id}`);

    const res = await ingest(s.source.id, s.secrets.token, { title: "Build passed ✅", body: "main @ 1a2b3c", url: "https://ci.example.com/1", priority: "high" });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ accepted: 1, duplicates: 0 });

    // Ciphertext at rest: plaintext must not be in the DB.
    const raw = await ctx.deps.db.query<{ title_enc: string; body_enc: string }>("SELECT title_enc, body_enc FROM notifications WHERE source_id = $1", [s.source.id]);
    expect(raw[0]!.title_enc).not.toContain("Build");
    expect(raw[0]!.body_enc).not.toContain("main");

    const list = await inbox(u.headers);
    expect(list.unread).toBe(1);
    expect(list.items[0]).toMatchObject({ title: "Build passed ✅", body: "main @ 1a2b3c", sourceName: "My script", readAt: null });

    await ctx.app.inject({ method: "POST", url: "/v1/notifications/read", headers: u.headers, payload: { ids: [list.items[0]!.id] } });
    expect((await inbox(u.headers)).unread).toBe(0);
    expect((await inbox(u.headers, "?unread=1")).items).toHaveLength(0);

    expect((await ctx.app.inject({ method: "DELETE", url: `/v1/notifications/${list.items[0]!.id}`, headers: u.headers })).statusCode).toBe(200);
    expect((await inbox(u.headers)).items).toHaveLength(0);
  });

  it("dedupes on dedupeKey, even after the first copy was deleted", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers);
    const p = { title: "once", dedupeKey: "evt-1" };
    expect((await ingest(s.source.id, s.secrets.token, p)).json().accepted).toBe(1);
    expect((await ingest(s.source.id, s.secrets.token, p)).json()).toMatchObject({ accepted: 0, duplicates: 1 });
    const [n] = (await inbox(u.headers)).items;
    await ctx.app.inject({ method: "DELETE", url: `/v1/notifications/${n!.id}`, headers: u.headers });
    expect((await ingest(s.source.id, s.secrets.token, p)).json().accepted).toBe(0);
  });

  it("paginates with a cursor", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers);
    for (let i = 0; i < 5; i++) {
      await ingest(s.source.id, s.secrets.token, { title: `n${i}` });
      await new Promise((r) => setTimeout(r, 5));
    }
    const p1 = await inbox(u.headers, "?limit=3");
    expect(p1.items.map((i) => i.title)).toEqual(["n4", "n3", "n2"]);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await inbox(u.headers, `?limit=3&before=${encodeURIComponent(p1.nextCursor!)}`);
    expect(p2.items.map((i) => i.title)).toEqual(["n1", "n0"]);
    expect(p2.nextCursor).toBeNull();
  });

  it("accepts an X-NotifyHub-Signature instead of a bearer token", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers);
    const body = JSON.stringify({ title: "signed" });
    const res = await ingest(s.source.id, null, body, { "x-notifyhub-signature": signNotifyHub(s.secrets.secret, body) });
    expect(res.statusCode).toBe(202);
    const forged = await ingest(s.source.id, null, body, { "x-notifyhub-signature": signNotifyHub("wrong-secret", body) });
    expect(forged.statusCode).toBe(401);
  });
});

describe("ingest authentication", () => {
  it("returns the same bare 401 for unknown source, wrong token and no token", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers);
    const cases = [
      await ingest("00000000-0000-4000-8000-00000000dead", s.secrets.token, { title: "x" }),
      await ingest(s.source.id, "nh_src_wrongwrongwrongwrong", { title: "x" }),
      await ingest(s.source.id, null, { title: "x" }),
      await ingest("not-a-uuid", s.secrets.token, { title: "x" }),
    ];
    for (const r of cases) {
      expect(r.statusCode).toBe(401);
      expect(r.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("a disabled source stops accepting; rotate kills the old token", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers);
    expect((await ingest(s.source.id, s.secrets.token, { title: "a" })).statusCode).toBe(202);

    const rot = await ctx.app.inject({ method: "POST", url: `/v1/sources/${s.source.id}/rotate`, headers: u.headers, payload: {} });
    const fresh = rot.json().secrets.token as string;
    expect(fresh).not.toBe(s.secrets.token);
    expect((await ingest(s.source.id, s.secrets.token, { title: "old" })).statusCode).toBe(401);
    expect((await ingest(s.source.id, fresh, { title: "new" })).statusCode).toBe(202);

    await ctx.app.inject({ method: "PATCH", url: `/v1/sources/${s.source.id}`, headers: u.headers, payload: { disabled: true } });
    expect((await ingest(s.source.id, fresh, { title: "off" })).statusCode).toBe(401);
  });

  it("rejects malformed payloads and rate-limits a flooding source", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers);
    expect((await ingest(s.source.id, s.secrets.token, { title: "" })).statusCode).toBe(400);
    expect((await ingest(s.source.id, s.secrets.token, "{not json")).statusCode).toBe(400);
    let limited = 0;
    for (let i = 0; i < 130; i++) if ((await ingest(s.source.id, s.secrets.token, { title: `f${i}` })).statusCode === 429) limited++;
    expect(limited).toBeGreaterThan(0);
  });

  it("isolates users: B can't see or touch A's data", async () => {
    const a = await signup(ctx);
    const b = await signup(ctx);
    const s = await createSource(ctx, a.headers);
    await ingest(s.source.id, s.secrets.token, { title: "secret of A" });
    expect((await inbox(b.headers)).items).toHaveLength(0);
    expect((await ctx.app.inject({ method: "GET", url: "/v1/sources", headers: b.headers })).json().sources).toHaveLength(0);
    expect((await ctx.app.inject({ method: "DELETE", url: `/v1/sources/${s.source.id}`, headers: b.headers })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "POST", url: `/v1/sources/${s.source.id}/rotate`, headers: b.headers, payload: {} })).statusCode).toBe(404);
    const [nA] = (await inbox(a.headers)).items;
    expect((await ctx.app.inject({ method: "DELETE", url: `/v1/notifications/${nA!.id}`, headers: b.headers })).statusCode).toBe(404);
  });
});

describe("provider connectors over HTTP", () => {
  it("github: valid signature accepted, forged rejected, ping answered, noise ignored", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers, { type: "github", name: "my repo" });
    expect(s.secrets.token).toBeNull(); // provider-signed: no bearer token handed out
    const sign = (raw: string, secret = s.secrets.secret) => ({ "x-hub-signature-256": "sha256=" + hmacHex(secret, raw) });

    const ping = JSON.stringify({ zen: "x" });
    const pong = await ingest(s.source.id, null, ping, { ...sign(ping), "x-github-event": "ping" });
    expect(pong.statusCode).toBe(200);

    const raw = JSON.stringify({ action: "completed", repository: { full_name: "me/app" }, workflow_run: { name: "CI", conclusion: "failure", head_branch: "main", html_url: "https://github.com/me/app/actions/1" } });
    const ok = await ingest(s.source.id, null, raw, { ...sign(raw), "x-github-event": "workflow_run", "x-github-delivery": "abc" });
    expect(ok.statusCode).toBe(202);
    expect((await inbox(u.headers)).items[0]).toMatchObject({ title: "me/app: CI failure" });

    expect((await ingest(s.source.id, null, raw, { ...sign(raw, "wrong"), "x-github-event": "workflow_run" })).statusCode).toBe(401);
    expect((await ingest(s.source.id, null, raw, { "x-github-event": "workflow_run" })).statusCode).toBe(401);
    // Tampering with the body after signing is caught.
    expect((await ingest(s.source.id, null, raw.replace("failure", "success"), { ...sign(raw), "x-github-event": "workflow_run" })).statusCode).toBe(401);
    // Same delivery id replayed => deduped.
    expect((await ingest(s.source.id, null, raw, { ...sign(raw), "x-github-event": "workflow_run", "x-github-delivery": "abc" })).json().accepted).toBe(0);
  });

  it("slack: url_verification handshake and event delivery with a user-supplied signing secret", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers, { type: "slack", name: "ws", secret: "slack-signing-secret-123" });
    const post = (obj: unknown) => {
      const raw = JSON.stringify(obj);
      const ts = String(Math.floor(Date.now() / 1000));
      return ingest(s.source.id, null, raw, { "x-slack-request-timestamp": ts, "x-slack-signature": "v0=" + hmacHex("slack-signing-secret-123", `v0:${ts}:${raw}`) });
    };
    const ch = await post({ type: "url_verification", challenge: "abc123" });
    expect(ch.json()).toEqual({ challenge: "abc123" });
    expect((await post({ type: "event_callback", event_id: "Ev9", event: { type: "app_mention", text: "hello" } })).statusCode).toBe(202);
    // Unsigned challenge must NOT be answered (would let anyone probe the endpoint).
    expect((await ingest(s.source.id, null, { type: "url_verification", challenge: "x" })).statusCode).toBe(401);
  });

  it("telegram: secret header", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers, { type: "telegram", name: "bot" });
    const upd = { update_id: 5, message: { chat: { first_name: "Rahim" }, text: "hi" } };
    expect((await ingest(s.source.id, null, upd, { "x-telegram-bot-api-secret-token": s.secrets.secret })).statusCode).toBe(202);
    expect((await ingest(s.source.id, null, upd, { "x-telegram-bot-api-secret-token": "nope" })).statusCode).toBe(401);
  });

  it("url-monitor sources can't be pushed to, and private URLs are refused at creation", async () => {
    const u = await signup(ctx);
    const bad = await ctx.app.inject({ method: "POST", url: "/v1/sources", headers: u.headers, payload: { type: "url-monitor", name: "m", config: { url: "http://169.254.169.254/latest/meta-data", kind: "page" } } });
    expect(bad.statusCode).toBe(400);
    const good = await createSource(ctx, u.headers, { type: "url-monitor", name: "blog", config: { url: "https://example.com/feed.xml", kind: "rss", intervalMinutes: 15 } });
    expect((await ingest(good.source.id, good.secrets.token, { title: "x" })).statusCode).toBe(400);
  });
});

describe("rules", () => {
  it("muted source is stored in the inbox but never pushed", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers);
    await registerFcm(u.headers, "mute-test-token");
    await ctx.app.inject({ method: "POST", url: "/v1/rules", headers: u.headers, payload: { type: "mute-source", sourceId: s.source.id } });
    ctx.fcm.sent.length = 0;
    await ingest(s.source.id, s.secrets.token, { title: "quiet please" });
    await ctx.deps.queue.idle();
    expect(ctx.fcm.sent).toHaveLength(0);
    expect((await inbox(u.headers)).items).toHaveLength(1);
  });

  it("can't reference another user's source", async () => {
    const a = await signup(ctx);
    const b = await signup(ctx);
    const s = await createSource(ctx, a.headers);
    const res = await ctx.app.inject({ method: "POST", url: "/v1/rules", headers: b.headers, payload: { type: "mute-source", sourceId: s.source.id } });
    expect(res.statusCode).toBe(400);
  });
});

describe("push delivery", () => {
  it("pushes plaintext to a plain device and a sealed blob to an E2EE device", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers);
    const kp = await generateKeyPair();
    await registerFcm(u.headers, "plain-device-token");
    await registerFcm(u.headers, "e2ee-device-token", kp.publicKey);
    ctx.fcm.sent.length = 0;

    await ingest(s.source.id, s.secrets.token, { title: "Order shipped", body: "arrives Friday", url: "https://shop.example.com/o/1" });
    await ctx.deps.queue.idle();

    expect(ctx.fcm.sent).toHaveLength(2);
    const plain = ctx.fcm.sent.find((x) => x.device.push_token!.startsWith("plain"))!.msg;
    expect(plain).toMatchObject({ title: "Order shipped", body: "arrives Friday" });
    expect(plain.sealed).toBeUndefined();

    const e2ee = ctx.fcm.sent.find((x) => x.device.push_token!.startsWith("e2ee"))!.msg;
    expect(e2ee.title).toBeUndefined();
    expect(e2ee.body).toBeUndefined();
    expect(JSON.stringify(e2ee)).not.toContain("Order shipped");
    // Only the device's private key can read it.
    expect(await openJson(e2ee.sealed!, kp.publicKey, kp.privateKey)).toMatchObject({ title: "Order shipped", body: "arrives Friday", source: "My script" });
    const other = await generateKeyPair();
    await expect(openJson(e2ee.sealed!, other.publicKey, other.privateKey)).rejects.toThrow();
  });

  it("removes a device the push service reports gone, keeps the others", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers);
    await registerFcm(u.headers, "dead-token");
    await registerFcm(u.headers, "alive-token");
    ctx.fcm.outcome = (d) => (d.push_token!.startsWith("dead") ? "gone" : "sent");
    ctx.fcm.sent.length = 0;
    await ingest(s.source.id, s.secrets.token, { title: "ping" });
    await ctx.deps.queue.idle();
    ctx.fcm.outcome = "sent";
    const left = (await ctx.app.inject({ method: "GET", url: "/v1/devices", headers: u.headers })).json().devices as unknown[];
    expect(left).toHaveLength(1);
    expect(ctx.fcm.sent.map((x) => x.device.push_token)).toEqual(["alive-token".padEnd(30, "x")]);
  });

  it("retries transient failures without re-sending to devices that already got it", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers);
    await registerFcm(u.headers, "flaky-token");
    await registerFcm(u.headers, "steady-token");
    let flakyCalls = 0;
    ctx.fcm.outcome = (d) => (d.push_token!.startsWith("flaky") && ++flakyCalls < 3 ? "failed" : "sent");
    ctx.fcm.sent.length = 0;
    await ingest(s.source.id, s.secrets.token, { title: "retry me" });
    // MemoryQueue retries via timers (5ms base): wait for convergence.
    for (let i = 0; i < 40 && ctx.fcm.sent.length < 2; i++) {
      await ctx.deps.queue.idle();
      await new Promise((r) => setTimeout(r, 25));
    }
    ctx.fcm.outcome = "sent";
    const byToken = (t: string) => ctx.fcm.sent.filter((x) => x.device.push_token!.startsWith(t)).length;
    expect(byToken("steady")).toBe(1); // never duplicated
    expect(byToken("flaky")).toBe(1); // delivered once it recovered
  });

  it("device registration: validates, is idempotent, enforces the web push allowlist, re-owns moved tokens", async () => {
    const a = await signup(ctx);
    const b = await signup(ctx);
    const r1 = await registerFcm(a.headers, "idem-token");
    const r2 = await registerFcm(a.headers, "idem-token");
    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(200);
    expect(r2.json().id).toBe(r1.json().id);

    const evil = await ctx.app.inject({ method: "POST", url: "/v1/devices", headers: a.headers, payload: { platform: "web", webPush: { endpoint: "https://evil.example.com/push", keys: { p256dh: "x".repeat(20), auth: "y".repeat(20) } } } });
    expect(evil.statusCode).toBe(400);
    const ok = await ctx.app.inject({ method: "POST", url: "/v1/devices", headers: a.headers, payload: { platform: "web", webPush: { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "x".repeat(20), auth: "y".repeat(20) } } } });
    expect(ok.statusCode).toBe(201);
    const mismatch = await ctx.app.inject({ method: "POST", url: "/v1/devices", headers: a.headers, payload: { platform: "android", webPush: { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "x".repeat(20), auth: "y".repeat(20) } } } });
    expect(mismatch.statusCode).toBe(400);

    // Same physical phone, different account logs in: ownership moves, A no longer receives B's notifications.
    await registerFcm(b.headers, "idem-token");
    expect((await ctx.app.inject({ method: "GET", url: "/v1/devices", headers: a.headers })).json().devices.some((d: { id: string }) => d.id === r1.json().id)).toBe(false);
  });

  it("users cannot delete each other's devices", async () => {
    const a = await signup(ctx);
    const b = await signup(ctx);
    const id = (await registerFcm(a.headers, "mine-token")).json().id as string;
    expect((await ctx.app.inject({ method: "DELETE", url: `/v1/devices/${id}`, headers: b.headers })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "DELETE", url: `/v1/devices/${id}`, headers: a.headers })).statusCode).toBe(200);
  });
});

describe("hardening", () => {
  it("never leaks internals on errors and sets security headers", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "not_found" });
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("CORS allows only the configured web origin", async () => {
    const good = await ctx.app.inject({ method: "OPTIONS", url: "/v1/sources", headers: { origin: "http://localhost:3000", "access-control-request-method": "POST" } });
    expect(good.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    const evil = await ctx.app.inject({ method: "OPTIONS", url: "/v1/sources", headers: { origin: "https://evil.example.com", "access-control-request-method": "POST" } });
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("source secrets are encrypted at rest and never returned by list endpoints", async () => {
    const u = await signup(ctx);
    const s = await createSource(ctx, u.headers);
    const [row] = await ctx.deps.db.query<{ secret_enc: string }>("SELECT secret_enc FROM sources WHERE id = $1", [s.source.id]);
    expect(row!.secret_enc).not.toContain(s.secrets.secret);
    const list = (await ctx.app.inject({ method: "GET", url: "/v1/sources", headers: u.headers })).body;
    expect(list).not.toContain(s.secrets.secret);
    expect(list).not.toContain(s.secrets.token!);
  });
});

describe("abuse limits (isolated app)", () => {
  it("brute-forcing ingest credentials is throttled, but valid traffic from the same IP is not counted", async () => {
    const c = await makeApp();
    try {
      const u = await signup(c);
      const s = await createSource(c, u.headers);
      const hit = (token: string) =>
        c.app.inject({ method: "POST", url: `/v1/ingest/${s.source.id}`, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, payload: { title: "x" } });

      for (let i = 0; i < 70; i++) expect((await hit(s.secrets.token!)).statusCode).toBe(202); // good traffic never trips the failure counter
      const codes: number[] = [];
      for (let i = 0; i < 35; i++) codes.push((await hit("nh_src_definitely-wrong-token")).statusCode);
      expect(codes.slice(0, 30).every((x) => x === 401)).toBe(true);
      expect(codes.slice(30).every((x) => x === 429)).toBe(true);
      // Even the right token is refused from the throttled IP until the window passes.
      expect((await hit(s.secrets.token!)).statusCode).toBe(429);
    } finally {
      await c.close();
    }
  });

  it("signup is rate limited per IP", async () => {
    const c = await makeApp({ STRICT_SIGNUP: "1" });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 12; i++) {
        codes.push((await c.app.inject({ method: "POST", url: "/v1/auth/signup", payload: { email: `s${i}@example.com`, password: "correct horse battery" } })).statusCode);
      }
      expect(codes.filter((x) => x === 201)).toHaveLength(10);
      expect(codes.filter((x) => x === 429)).toHaveLength(2);
    } finally {
      await c.close();
    }
  });

  it("login is rate limited per IP+email", async () => {
    const c = await makeApp();
    try {
      const u = await signup(c);
      const codes: number[] = [];
      for (let i = 0; i < 12; i++) codes.push((await c.app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: u.email, password: "wrong-password-1" } })).statusCode);
      expect(codes.slice(0, 10).every((x) => x === 401)).toBe(true);
      expect(codes.slice(10).every((x) => x === 429)).toBe(true);
    } finally {
      await c.close();
    }
  });
});

describe("test alarm (Settings > Ring a test alarm now)", () => {
  const post = (headers: Record<string, string>) => ctx.app.inject({ method: "POST", url: "/v1/notifications/test-alarm", headers, payload: {} });

  it("needs login and a source; rings through FCM on the alarm channel; one per minute", async () => {
    expect((await ctx.app.inject({ method: "POST", url: "/v1/notifications/test-alarm", payload: {} })).statusCode).toBe(401);

    const u = await signup(ctx);
    expect((await post(u.headers)).statusCode).toBe(409); // no source yet

    await createSource(ctx, u.headers);
    await registerFcm(u.headers, "alarm-test-token");
    ctx.fcm.sent.length = 0;
    const r = await post(u.headers);
    expect(r.statusCode).toBe(200);
    await ctx.deps.queue.idle();

    expect(ctx.fcm.sent).toHaveLength(1);
    expect(ctx.fcm.sent[0]!.msg).toMatchObject({ alarm: true, priority: "high", title: "Test alarm ⏰" });
    expect((await inbox(u.headers)).items.map((i) => i.title)).toEqual(["Test alarm ⏰"]);

    expect((await post(u.headers)).statusCode).toBe(429);
  });
});

describe("alarm mode per device (Settings > Lunch alarm)", () => {
  const post = (headers: Record<string, string>) => ctx.app.inject({ method: "POST", url: "/v1/notifications/test-alarm", headers, payload: {} });
  const setMode = (headers: Record<string, string>, id: string, alarmMode: string) =>
    ctx.app.inject({ method: "PATCH", url: `/v1/devices/${id}`, headers, payload: { alarmMode } });
  const resetLimit = () => ctx.deps.db.query("UPDATE notifications SET created_at = created_at - interval '5 minutes'");

  it("default = loud notification; screen = data-only full-screen alarm; off = ordinary notification", async () => {
    const u = await signup(ctx);
    await createSource(ctx, u.headers);
    const reg = await ctx.app.inject({ method: "POST", url: "/v1/devices", headers: u.headers, payload: { platform: "android", pushToken: "alarm-mode-token-aaaaaaaa" } });
    const id = reg.json().id as string;
    const last = () => ctx.fcm.sent[ctx.fcm.sent.length - 1]!.msg;

    await post(u.headers);
    await ctx.deps.queue.idle();
    expect(last()).toMatchObject({ alarm: true, alarmScreen: false });

    expect((await setMode(u.headers, id, "screen")).statusCode).toBe(200);
    await resetLimit();
    await post(u.headers);
    await ctx.deps.queue.idle();
    expect(last()).toMatchObject({ alarm: true, alarmScreen: true, title: "Test alarm ⏰" });

    expect((await setMode(u.headers, id, "off")).statusCode).toBe(200);
    await resetLimit();
    await post(u.headers);
    await ctx.deps.queue.idle();
    expect(last()).toMatchObject({ alarm: false, alarmScreen: false });
    expect((await inbox(u.headers)).items).toHaveLength(3); // still in the inbox either way

    expect((await ctx.app.inject({ method: "GET", url: "/v1/devices", headers: u.headers })).json().devices[0].alarmMode).toBe("off");
  });

  it("registering can set the mode; bad values and other people's devices are rejected", async () => {
    const a = await signup(ctx);
    const b = await signup(ctx);
    const reg = await ctx.app.inject({ method: "POST", url: "/v1/devices", headers: a.headers, payload: { platform: "android", pushToken: "alarm-mode-token-bbbbbbbb", alarmMode: "screen" } });
    const id = reg.json().id as string;
    expect((await ctx.app.inject({ method: "GET", url: "/v1/devices", headers: a.headers })).json().devices[0].alarmMode).toBe("screen");
    expect((await setMode(a.headers, id, "loud")).statusCode).toBe(400);
    expect((await setMode(b.headers, id, "off")).statusCode).toBe(404);
  });
});
