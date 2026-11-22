import type { Db } from "../db/client";

export type MaintenanceResult = { sessions: number; notifications: number };

/**
 * Housekeeping, safe to run any time and as often as you like (every delete is by age):
 *  - sessions that expired more than a day ago (they are otherwise only removed on log-out)
 *  - notifications older than `retentionDays`, and with them their delivery records (ON DELETE CASCADE)
 *
 * Today's Khabo Ki notices and reminders are far younger than any allowed retention (minimum 7 days), and the
 * reminder bookkeeping lives on the source row, not in old notifications, so alarms are never affected.
 */
export async function runMaintenance(db: Db, opts: { retentionDays: number; now?: Date }): Promise<MaintenanceResult> {
  const now = (opts.now ?? new Date()).toISOString();
  const days = Math.max(7, Math.floor(opts.retentionDays));
  const [s] = await db.query<{ n: number }>(
    `WITH d AS (DELETE FROM sessions WHERE expires_at < $1::timestamptz - interval '1 day' RETURNING 1) SELECT count(*)::int AS n FROM d`,
    [now],
  );
  const [n] = await db.query<{ n: number }>(
    `WITH d AS (DELETE FROM notifications WHERE created_at < $1::timestamptz - make_interval(days => $2) RETURNING 1) SELECT count(*)::int AS n FROM d`,
    [now, days],
  );
  return { sessions: s?.n ?? 0, notifications: n?.n ?? 0 };
}

/** First run a few minutes after boot, then daily. Returns a stop function. */
export function startMaintenance(db: Db, retentionDays: number, log: (m: string) => void = console.log, firstDelayMs = 5 * 60_000): () => void {
  const run = async () => {
    try {
      const r = await runMaintenance(db, { retentionDays });
      log(`maintenance: removed ${r.sessions} expired session(s), ${r.notifications} notification(s) older than ${retentionDays} days`);
    } catch (e) {
      log(`maintenance failed: ${e instanceof Error ? e.message : "unknown"}`);
    }
  };
  const first = setTimeout(run, firstDelayMs);
  const daily = setInterval(run, 24 * 3600_000);
  first.unref();
  daily.unref();
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
