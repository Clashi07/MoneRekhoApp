import { startMaintenance } from "./maintenance";
import type { MonitorState } from "../connectors/url-monitor";
import { pollSource } from "../connectors/url-monitor";
import type { SourceRow } from "../db/rows";
import { safeFetchText } from "../security/ssrf";
import { recordNotification, type NotifyDeps } from "../services/notify";
import { pollDueSiteLogins, type SiteDeps } from "./sites";

/**
 * Claims up to `batch` due url-monitor sources (FOR UPDATE SKIP LOCKED => several workers never poll the
 * same source twice), polls each, records new items. A failing source is logged and retried next interval.
 */
export async function pollDueSources(
  deps: NotifyDeps,
  opts: { fetchText?: typeof safeFetchText; log?: (m: string) => void; batch?: number } = {},
): Promise<number> {
  const { db } = deps;
  const log = opts.log ?? (() => {});
  const due = await db.query<SourceRow>(
    `UPDATE sources SET last_polled_at = now()
     WHERE id IN (
       SELECT id FROM sources
       WHERE type = 'url-monitor' AND disabled = false
         AND (last_polled_at IS NULL
              OR last_polled_at < now() - make_interval(mins => COALESCE((config->>'intervalMinutes')::int, 30)))
       ORDER BY last_polled_at NULLS FIRST
       LIMIT $1
       FOR UPDATE SKIP LOCKED)
     RETURNING *`,
    [opts.batch ?? 20],
  );

  for (const src of due) {
    try {
      const result = await pollSource(src.config, src.state as MonitorState, opts.fetchText);
      for (const n of result.notifications) await recordNotification(deps, src, n);
      await db.query("UPDATE sources SET state = $1::jsonb, last_seen_at = now() WHERE id = $2", [JSON.stringify(result.state), src.id]);
    } catch (e) {
      log(`url-monitor ${src.id.slice(0, 8)} failed: ${e instanceof Error ? e.message : "unknown"}`);
    }
  }
  return due.length;
}

/** Runs pollDueSources + site logins on a timer. Returns a stop function. */
export function startPollers(deps: SiteDeps, log: (m: string) => void = console.log, everyMs = 60_000, retentionDays = 90): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await pollDueSources(deps, { log });
      await pollDueSiteLogins(deps, { log });
    } catch (e) {
      log(`poller error: ${e instanceof Error ? e.message : "unknown"}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(tick, everyMs);
  t.unref();
  void tick();
  const stopMaintenance = startMaintenance(deps.db, retentionDays, log);
  return () => {
    clearInterval(t);
    stopMaintenance();
  };
}
