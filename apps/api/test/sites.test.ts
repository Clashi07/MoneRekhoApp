import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SiteCredentials } from "@notify-hub/shared";
import { dhakaDate, readLunchPage } from "../src/sites/khabo-ki";
import { SiteLoginError, type SiteAdapter, type SiteCheck, type SiteSession } from "../src/sites/types";
import { pollDueSiteLogins, sessionCache } from "../src/workers/sites";
import { makeApp, signup, type TestCtx } from "./helpers";

const PASSWORD = "S3cret-Lunch-Pass!";

class FakeKhabo implements SiteAdapter {
  id = "khabo-ki" as const;
  label = "Khabo Ki?";
  password = PASSWORD;
  logins = 0;
  page: SiteCheck = { state: "idle", status: "No menu yet today" };
  down = false;
  async login(c: SiteCredentials): Promise<SiteSession> {
    this.logins++;
    if (this.down) throw new Error("network down");
    if (c.username.replace(/\D/g, "") !== "01700000000" || c.password !== this.password) throw new SiteLoginError("wrong phone or password");
    return new Map([["sb-auth", "session"]]);
  }
  async check(): Promise<SiteCheck> {
    return this.page;
  }
}

let ctx: TestCtx;
let site: FakeKhabo;
beforeAll(async () => {
  ctx = await makeApp();
  site = new FakeKhabo();
  ctx.deps.sites["khabo-ki"] = site;
});
afterAll(() => ctx.close());

const create = (headers: Record<string, string>, password = PASSWORD, extra: Record<string, unknown> = {}) =>
  ctx.app.inject({
    method: "POST",
    url: "/v1/sources",
    headers,
    payload: { type: "site-login", name: "Khabo Ki?", config: { site: "khabo-ki", intervalMinutes: 5 }, credentials: { username: "01700000000", password }, ...extra },
  });

const poll = async () => {
  // make every site-login source due again
  await ctx.deps.db.query("UPDATE sources SET last_polled_at = NULL WHERE type = 'site-login'");
  await pollDueSiteLogins(ctx.deps);
  await ctx.deps.queue.idle();
};

describe("site-login sources: credentials are verified, encrypted, never returned", () => {
  it("rejects a wrong password and stores nothing", async () => {
    const u = await signup(ctx);
    const res = await create(u.headers, "wrong-password");
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "login_failed" });
    const list = (await ctx.app.inject({ method: "GET", url: "/v1/sources", headers: u.headers })).json().sources;
    expect(list).toHaveLength(0);
  });

  it("saves a working login encrypted; no API response ever contains it", async () => {
    const u = await signup(ctx);
    const res = await create(u.headers);
    expect(res.statusCode).toBe(201);
    expect(res.json().secrets).toBeNull();
    expect(res.body).not.toContain(PASSWORD);
    const id = res.json().source.id as string;

    const list = await ctx.app.inject({ method: "GET", url: "/v1/sources", headers: u.headers });
    expect(list.body).not.toContain(PASSWORD);
    expect(list.body).not.toContain("01700000000");

    const [row] = await ctx.deps.db.query<{ secret_enc: string; config: unknown }>("SELECT secret_enc, config FROM sources WHERE id = $1", [id]);
    expect(row!.secret_enc).not.toContain(PASSWORD);
    expect(JSON.stringify(row!.config)).not.toContain(PASSWORD);
    // Ciphertext is bound to this source: it cannot be decrypted as another row's secret.
    expect(() => ctx.deps.vault.decrypt(row!.secret_enc, "00000000-0000-0000-0000-000000000000")).toThrow();

    const rot = await ctx.app.inject({ method: "POST", url: `/v1/sources/${id}/rotate`, headers: u.headers, payload: { rotateSecret: false } });
    expect(rot.statusCode).toBe(400);
    expect(rot.body).not.toContain(PASSWORD);

    // webhooks can't post into it
    const ing = await ctx.app.inject({ method: "POST", url: `/v1/ingest/${id}`, headers: { "content-type": "application/json" }, payload: "{}" });
    expect(ing.statusCode).not.toBe(202);
  });

  it("limits login verification attempts per user (no password guessing through the hub)", async () => {
    const u = await signup(ctx);
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await create(u.headers, `guess-${i}`)).statusCode);
    expect(codes.slice(0, 5)).toEqual([400, 400, 400, 400, 400]);
    expect(codes[5]).toBe(429);
  });

  it("refuses credentials on other source types and missing credentials on site-login", async () => {
    const u = await signup(ctx);
    const a = await ctx.app.inject({ method: "POST", url: "/v1/sources", headers: u.headers, payload: { type: "generic", name: "x", credentials: { username: "a", password: "b" } } });
    expect(a.statusCode).toBe(400);
    const b = await ctx.app.inject({ method: "POST", url: "/v1/sources", headers: u.headers, payload: { type: "site-login", name: "x", config: { site: "khabo-ki" } } });
    expect(b.statusCode).toBe(400);
  });

  it("can't touch another user's site source", async () => {
    const a = await signup(ctx);
    const b = await signup(ctx);
    const id = (await create(a.headers)).json().source.id;
    const r = await ctx.app.inject({ method: "POST", url: `/v1/sources/${id}/credentials`, headers: b.headers, payload: { username: "01700000000", password: PASSWORD } });
    expect(r.statusCode).toBe(404);
  });
});

describe("site-login poller", () => {
  it("idle -> status; menu -> one notification per day; wrong password -> paused + alert; new password -> resumes", async () => {
    const u = await signup(ctx);
    const id = (await create(u.headers)).json().source.id as string;
    const sources = async () => (await ctx.app.inject({ method: "GET", url: "/v1/sources", headers: u.headers })).json().sources as { id: string; status: string }[];
    const inbox = async () => (await ctx.app.inject({ method: "GET", url: "/v1/notifications", headers: u.headers })).json().items as { title: string; body: string }[];

    site.page = { state: "idle", status: "No menu yet today" };
    await poll();
    expect((await sources()).find((s) => s.id === id)!.status).toBe("No menu yet today");
    expect(await inbox()).toHaveLength(0);

    site.page = {
      state: "event",
      status: "Menu is up",
      notification: { title: "Today's lunch is up 🍛", body: "beef + khichuri · Chicken + khichuri", priority: "high", dedupeKey: "khaboki:2026-11-21:menu", url: "https://khabo-ki.vercel.app/employee" },
    };
    await poll();
    await poll(); // same day: no duplicate
    expect((await inbox()).map((n) => n.title)).toEqual(["Today's lunch is up 🍛"]);

    // Password changed on the site: session expires, re-login fails.
    site.password = "changed-elsewhere";
    sessionCache.delete(id);
    await poll();
    expect((await sources()).find((s) => s.id === id)!.status).toMatch(/Login failed/);
    expect((await inbox())[0]!.title).toBe("Khabo Ki? login failed");
    const before = site.logins;
    await poll();
    expect(site.logins).toBe(before); // parked: never retries a rejected password

    const upd = await ctx.app.inject({ method: "POST", url: `/v1/sources/${id}/credentials`, headers: u.headers, payload: { username: "01700000000", password: "changed-elsewhere" } });
    expect(upd.statusCode).toBe(200);
    expect(upd.body).not.toContain("changed-elsewhere");
    site.page = { state: "idle", status: "No menu yet today" };
    await poll();
    expect((await sources()).find((s) => s.id === id)!.status).toBe("No menu yet today");
    site.password = PASSWORD;
  });

  it("site down is not a login failure: keeps polling", async () => {
    const u = await signup(ctx);
    const id = (await create(u.headers)).json().source.id as string;
    sessionCache.delete(id);
    site.down = true;
    await poll();
    site.down = false;
    const s = (await ctx.app.inject({ method: "GET", url: "/v1/sources", headers: u.headers })).json().sources[0];
    expect(s.status).toMatch(/unreachable/);
    const [row] = await ctx.deps.db.query<{ state: { authError?: boolean } }>("SELECT state FROM sources WHERE id = $1", [id]);
    expect(row!.state.authError).toBeUndefined();
  });

  it("deleting the source deletes the encrypted login", async () => {
    const u = await signup(ctx);
    const id = (await create(u.headers)).json().source.id as string;
    await ctx.app.inject({ method: "DELETE", url: `/v1/sources/${id}`, headers: u.headers });
    expect(await ctx.deps.db.query("SELECT 1 FROM sources WHERE id = $1", [id])).toHaveLength(0);
    expect(sessionCache.has(id)).toBe(false);
  });
});

describe("Khabo Ki? page reader", () => {
  const shell = (card: string) =>
    `<html><head><script>self.__next_f.push([1,"Today's lunch rsc"])</script></head><body><nav>Today Parties Money</nav><main><h1>Today&#x27;s lunch</h1><p>21 Nov 2026</p><section>${card}</section></main></body></html>`;
  it("reads 'no menu', a menu, and never mistakes login/error pages for a menu", () => {
    expect(readLunchPage(shell("<p>No menu published yet. Check back once the kitchen list is in.</p>"))).toEqual({ state: "none" });
    const m = readLunchPage(shell("<h3>beef + khichuri</h3><h3>Chicken + khichuri</h3>"));
    expect(m).toMatchObject({ state: "menu" });
    expect((m as { summary: string }).summary).toBe("beef + khichuri · Chicken + khichuri");
    expect(readLunchPage("", "https://khabo-ki.vercel.app/login").state).toBe("login");
    expect(readLunchPage("<h1>500</h1>").state).toBe("unknown");
  });
  it("uses Dhaka's date", () => {
    expect(dhakaDate(new Date("2026-11-20T20:00:00Z"))).toBe("2026-11-21");
  });
});
