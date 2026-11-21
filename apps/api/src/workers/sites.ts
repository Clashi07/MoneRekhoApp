import { SiteCredentials, SiteLoginConfig } from "@notify-hub/shared";
import type { SourceRow } from "../db/rows";
import { recordNotification, type NotifyDeps } from "../services/notify";
import { SiteLoginError, type SiteRegistry, type SiteSession } from "../sites/types";

/**
 * Live site sessions, by source id. Memory only: a restart just logs in again with the encrypted login.
 * The decrypted password itself is never cached; it exists only for the duration of a login call.
 */
export const sessionCache = new Map<string, SiteSession>();

type SiteState = { status: string; authError?: boolean; checkedAt?: string };

export type SiteDeps = NotifyDeps & { sites: SiteRegistry };

async function setState(deps: SiteDeps, id: string, state: SiteState, seen = true) {
  await deps.db.query(`UPDATE sources SET state = $1::jsonb${seen ? ", last_seen_at = now()" : ""} WHERE id = $2`, [JSON.stringify(state), id]);
}

/**
 * Claims due site-login sources and checks each one. A source whose login was rejected is parked
 * (authError) until the user saves a new password: retrying a wrong password could lock their account.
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
    const checkedAt = new Date().toISOString();
    const cfg = SiteLoginConfig.safeParse(src.config);
    const adapter = cfg.success ? deps.sites[cfg.data.site] : undefined;
    if (!adapter) {
      await setState(deps, src.id, { status: "This site is not available on the server", checkedAt }, false);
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
      let result = await adapter.check(session, opts.now);
      if (result.state === "login") {
        session = await login(); // session expired
        result = await adapter.check(session, opts.now);
      }

      if (result.state === "event") {
        await recordNotification(deps, src, result.notification);
        await setState(deps, src.id, { status: result.status, checkedAt });
      } else if (result.state === "idle") {
        await setState(deps, src.id, { status: result.status, checkedAt });
      } else {
        await setState(deps, src.id, { status: "Could not read the page, will retry", checkedAt }, false);
        log(`site ${src.id.slice(0, 8)}: ${result.state === "unknown" ? result.reason : "still logged out"}`);
      }
    } catch (e) {
      if (e instanceof SiteLoginError) {
        sessionCache.delete(src.id);
        await setState(deps, src.id, { status: "Login failed: update your password", authError: true, checkedAt }, false);
        await recordNotification(deps, src, {
          title: `${adapter.label} login failed`,
          body: "Your saved password no longer works. Open MoneRekho → Sources to update it. Checking is paused until then.",
          priority: "high",
          dedupeKey: `site-auth-failed:${checkedAt.slice(0, 16)}`,
        });
      } else {
        // Network / site down: keep the source active, try again next interval. Never log the error object.
        log(`site ${src.id.slice(0, 8)} check failed (${adapter.id})`);
        await setState(deps, src.id, { status: "Site unreachable, will retry", checkedAt }, false);
      }
    }
  }
  return due.length;
}
