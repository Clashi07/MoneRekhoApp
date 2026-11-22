import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { backupFileName, BACKUP_TABLES, exportAll } from "../src/db/backup";
import { startKeepAlive } from "../src/workers/keepalive";
import { runMaintenance } from "../src/workers/maintenance";
import { createSource, makeApp, signup, type TestCtx } from "./helpers";

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await makeApp();
});
afterAll(() => ctx.close());

const ago = (days: number) => `now() - interval '${days} days'`;

describe("daily housekeeping", () => {
  it("deletes old notifications (and their delivery records) and long-expired sessions; keeps everything recent", async () => {
    const u = await signup(ctx);
    const { source } = await createSource(ctx, u.headers);
    const db = ctx.deps.db;
    const add = async (age: number, key: string) =>
      (
        await db.query<{ id: string }>(
          `INSERT INTO notifications (user_id, source_id, title_enc, body_enc, dedupe_key, created_at) VALUES ($1,$2,'t','b',$3, ${ago(age)}) RETURNING id`,
          [u.userId, source.id, key],
        )
      )[0]!.id;
    const old = await add(120, "old");
    const edge = await add(89, "edge");
    const today = await add(0, "khaboki:today:menu");
    await db.query("INSERT INTO channel_deliveries (notification_id, channel, status) VALUES ($1,'discord','sent')", [old]);

    // one live session (the signup one) + one that expired long ago + one that expired an hour ago
    await db.query(`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1,'h-old', ${ago(10)}), ($1,'h-recent', now() - interval '1 hour')`, [u.userId]);

    const r = await runMaintenance(db, { retentionDays: 90 });
    expect(r.notifications).toBeGreaterThanOrEqual(1);
    expect(r.sessions).toBeGreaterThanOrEqual(1);

    const ids = (await db.query<{ id: string }>("SELECT id FROM notifications WHERE user_id = $1", [u.userId])).map((x) => x.id);
    expect(ids).not.toContain(old);
    expect(ids).toEqual(expect.arrayContaining([edge, today])); // day 89 and today's lunch notice survive
    expect(await db.query("SELECT 1 FROM channel_deliveries WHERE notification_id = $1", [old])).toHaveLength(0); // cascade
    const hashes = (await db.query<{ token_hash: string }>("SELECT token_hash FROM sessions WHERE user_id = $1", [u.userId])).map((x) => x.token_hash);
    expect(hashes).not.toContain("h-old");
    expect(hashes).toContain("h-recent"); // only deleted after a full day past expiry
    expect(hashes.length).toBeGreaterThanOrEqual(2); // the live login session is untouched
    expect((await ctx.app.inject({ method: "GET", url: "/v1/auth/me", headers: u.headers })).statusCode).toBe(200);
  });

  it("never goes below a 7-day retention, even if configured lower", async () => {
    const u = await signup(ctx);
    const { source } = await createSource(ctx, u.headers);
    await ctx.deps.db.query(`INSERT INTO notifications (user_id, source_id, title_enc, body_enc, created_at) VALUES ($1,$2,'t','b', ${ago(3)})`, [u.userId, source.id]);
    await runMaintenance(ctx.deps.db, { retentionDays: 0 });
    expect(await ctx.deps.db.query("SELECT 1 FROM notifications WHERE user_id = $1", [u.userId])).toHaveLength(1);
  });
});

describe("keep-alive", () => {
  it("requests <url>/health on every tick, logs only the first failure of a streak, and stops", async () => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      let ok = false;
      const http = (async (url: string) => {
        calls.push(url);
        return new Response("", { status: ok ? 200 : 503 });
      }) as unknown as typeof fetch;
      const logs: string[] = [];
      const stop = startKeepAlive("https://example.test/", (m) => logs.push(m), 1000, http);
      await vi.advanceTimersByTimeAsync(3100);
      expect(calls).toEqual(Array(3).fill("https://example.test/health"));
      expect(logs).toHaveLength(1); // 3 failures, one log line
      ok = true;
      await vi.advanceTimersByTimeAsync(1000);
      stop();
      await vi.advanceTimersByTimeAsync(5000);
      expect(calls).toHaveLength(4); // nothing after stop()
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("backup export", () => {
  it("exports every table and names the file by date", async () => {
    const u = await signup(ctx);
    const data = await exportAll(ctx.deps.db);
    expect(Object.keys(data)).toEqual([...BACKUP_TABLES]);
    expect((data.users as { id: string }[]).some((r) => r.id === u.userId)).toBe(true);
    expect(backupFileName(new Date("2026-11-22T15:30:00Z"))).toBe("monerekho-20261122-1530.json.gz");
  });
});
