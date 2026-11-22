import type { NormalizedNotification, Rule } from "@notify-hub/shared";
import { HttpUrl, Rule as RuleSchema } from "@notify-hub/shared";
import type { Db } from "../db/client";
import type { SourceRow } from "../db/rows";
import type { DeliveryQueue } from "../delivery/queue";
import { evaluateRules } from "../rules/engine";
import type { Vault } from "../security/crypto";

export type NotifyDeps = { db: Db; vault: Vault; queue: DeliveryQueue };

const clamp = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export async function loadRules(db: Db, userId: string): Promise<Rule[]> {
  const rows = await db.query<{ data: unknown }>("SELECT data FROM rules WHERE user_id = $1", [userId]);
  // Re-validate on read: a bad row must never break ingestion.
  return rows.flatMap((r) => {
    const p = RuleSchema.safeParse(r.data);
    return p.success ? [p.data] : [];
  });
}

/**
 * Single entry point used by webhooks AND pollers: normalize -> rules -> encrypt -> store -> enqueue.
 * Returns null when the notification was a duplicate (same source + dedupeKey).
 * Rules only gate PUSH; everything is kept in the inbox.
 */
export async function recordNotification(
  { db, vault, queue }: NotifyDeps,
  source: SourceRow,
  n: NormalizedNotification,
): Promise<{ id: string; delivered: boolean } | null> {
  const title = clamp(n.title, 120) || "(untitled)";
  const body = clamp(n.body ?? "", 500);
  const priority = n.priority ?? "normal";
  const url = n.url && HttpUrl.safeParse(n.url).success ? n.url : null;

  const rules = await loadRules(db, source.user_id);
  const decision = evaluateRules(rules, { sourceId: source.id, title, body, priority, now: new Date() });

  const rows = await db.query<{ id: string }>(
    `INSERT INTO notifications (user_id, source_id, title_enc, body_enc, url, priority, dedupe_key, suppressed, suppress_reason, alarm)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (source_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
     RETURNING id`,
    [
      source.user_id,
      source.id,
      vault.encrypt(title, source.user_id),
      vault.encrypt(body, source.user_id),
      url,
      priority,
      n.dedupeKey ?? null,
      !decision.deliver,
      decision.deliver ? null : decision.reason,
      n.alarm === true,
    ],
  );
  const row = rows[0];
  if (!row) return null;
  if (decision.deliver) await queue.enqueue({ notificationId: row.id });
  return { id: row.id, delivered: decision.deliver };
}
