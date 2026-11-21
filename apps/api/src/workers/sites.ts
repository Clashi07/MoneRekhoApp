import { SiteCredentials, SiteLoginConfig } from "@notify-hub/shared";
import type { SourceRow } from "../db/rows";
import { recordNotification, type NotifyDeps } from "../services/notify";
import { SiteLoginError, type SiteRegistry, type SiteSession } from "../sites/types";

/**
 * Live site sessions, by source id. Memory only: a restart just logs in again with the encrypted login.
 * The decrypted password itself is never cached; it exists only for the duration of a login call.
 */
export const sessionCache = new Map<string, SiteSession>();

/** Reminder bookkeeping for the current "open" item (e.g. today's lunch). `key` = its dedupe key. */
type Series = { key: string; count: number; lastAt: string };
type SiteState = { status: string; authError?: boolean; checkedAt?: string; series?: Series };

export type SiteDeps = NotifyDeps & { sites: SiteRegistry };

/** Has the user read (or dismissed) the first notice or any reminder of this series? */
async function seriesHandled(deps: SiteDeps, sourceId: string, key: string): Promise<boolean> {
  const rows = await deps.db.query(
    `SELECT 1 FROM notifications
     WHERE source_id = $1 AND (dedupe_key = $2 OR dedupe_key LIKE $3)
       AND (read_at IS NOT NULL OR deleted_at IS NOT NULL) LIMIT 1`,
    [sourceId, key, `${key}:r%`],
  );
  return rows.length > 0;
}

/**
 * Claims due site-login sources and checks each one. A source whose login was rejected is parked
 * (authError) until the user saves a new password: retrying a wrong password could lock their account.
 *
 * "open" items: one notice when first seen; then, only while it is still UNREAD and still open, a reminder
 * every `remindEveryMinutes` (at most `maxReminders`). Reading/dismissing any of them stops reminders.
 * "closed": nothing is sent.
 */
export async function pollDueSiteLogins(deps: SiteDeps, opts: { log?: (m: string) => void; batch?: number; now?: Date } = {}): Promise<number> {
  const log = opts.log ?? (() => {});
  const due = await deps.db.query<SourceRow>(
    `UPDATE sources SET last_polled_at = now()
     WHERE id IN (
       SELECT id FROM sources
       WHERE type = 'site-login' AND disabled = false AND COALESCE(state->>'authError', 'false') <> 'true'
         AND (last_polled_at IS NULL
              OR last_polled_at < now() - make_interval(mins => COALESCE((config->>'intervalMinutes')::int, 5)))
       ORDER BY last_polled_at NULLS FIRST
       LIMIT $1
       FOR UPDATE SKIP LOCKED)
     RETURNING *`,
    [opts.batch ?? 20],
  );

  for (const src of due) {
    const now = opts.now ?? new Date();
    let state = (src.state ?? {}) as SiteState;
    /** Merge into the stored state (keeps reminder bookkeeping across checks). */
    const commit = async (patch: Partial<SiteState>, seen = true) => {
      state = { ...state, ...patch, checkedAt: now.toISOString() };
      await deps.db.query(`UPDATE sources SET state = $1::jsonb${seen ? ", last_seen_at = now()" : ""} WHERE id = $2`, [JSON.stringify(state), src.id]);
    };

    const cfg = SiteLoginConfig.safeParse(src.config);
    const adapter = cfg.success ? deps.sites[cfg.data.site] : undefined;
    if (!cfg.success || !adapter) {
      await commit({ status: "This site is not available on the server" }, false);
      continue;
    }
    try {
      const login = async () => {
        const creds = SiteCredentials.parse(JSON.parse(deps.vault.decrypt(src.secret_enc, src.id)));
        const s = await adapter.login(creds);
        sessionCache.set(src.id, s);
        return s;
      };
      let session = sessionCache.get(src.id) ?? (await login());
      let result = await adapter.check(session, now);
      if (result.state === "login") {
        session = await login(); // session expired
        result = await adapter.check(session, now);
      }

      if (result.state === "event") {
        await recordNotification(deps, src, result.notification);
        await commit({ status: result.status });
      } else if (result.state === "open") {
        const key = result.notification.dedupeKey ?? "open";
        const series = state.series?.key === key ? state.series : undefined;
        if (!series) {
          await recordNotification(deps, src, result.notification); // duplicate-safe if state was lost
          await commit({ status: result.status, series: { key, count: 0, lastAt: now.toISOString() } });
        } else if (await seriesHandled(deps, src.id, key)) {
          await commit({ status: "Menu is up, you've seen it: no more reminders" });
        } else if (series.count >= cfg.data.maxReminders) {
          await commit({ status: `Menu is up, unread (${series.count} reminder${series.count === 1 ? "" : "s"} sent, that's the limit)` });
        } else if (now.getTime() - Date.parse(series.lastAt) >= cfg.data.remindEveryMinutes * 60_000) {
          const n = series.count + 1;
          await recordNotification(deps, src, result.reminder(n));
          await commit({ status: `Menu is up, unread: reminder ${n} sent`, series: { ...series, count: n, lastAt: now.toISOString() } });
        } else {
          await commit({ status: "Menu is up, waiting for you to read it" });
        }
      } else if (result.state === "closed" || result.state === "idle") {
        await commit({ status: result.status });
      } else {
        await commit({ status: "Could not read the page, will retry" }, false);
        log(`site ${src.id.slice(0, 8)}: ${result.state === "unknown" ? result.reason : "still logged out"}`);
      }
    } catch (e) {
      if (e instanceof SiteLoginError) {
        sessionCache.delete(src.id);
        await commit({ status: "Login failed: update your password", authError: true }, false);
        await recordNotification(deps, src, {
          title: `${adapter.label} login failed`,
          body: "Your saved password no longer works. Open MoneRekho → Sources to update it. Checking is paused until then.",
          priority: "high",
          dedupeKey: `site-auth-failed:${now.toISOString().slice(0, 16)}`,
        });
      } else {
        // Network / site down: keep the source active, try again next interval. Never log the error object.
        log(`site ${src.id.slice(0, 8)} check failed (${adapter.id})`);
        await commit({ status: "Site unreachable, will retry" }, false);
      }
    }
  }
  return due.length;
}
