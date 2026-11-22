import { sealJson } from "@notify-hub/crypto";
import type { Db } from "../db/client";
import type { DeviceRow, NotificationRow } from "../db/rows";
import type { Vault } from "../security/crypto";
import type { PushMessage, Senders, SendOutcome } from "./types";

export type DeliverDeps = { db: Db; vault: Vault; senders: Senders; log?: (msg: string) => void };

/**
 * Fan one stored notification out to every device of its owner.
 *  - skips devices that already got it (safe to retry)
 *  - deletes devices the push service says are gone (uninstalled / unsubscribed)
 *  - throws if any device failed transiently so the queue retries only those
 */
export async function deliverNotification({ db, vault, senders, log }: DeliverDeps, notificationId: string): Promise<void> {
  const [n] = await db.query<NotificationRow & { source_name: string }>(
    `SELECT n.*, s.name AS source_name FROM notifications n JOIN sources s ON s.id = n.source_id
     WHERE n.id = $1 AND n.deleted_at IS NULL AND n.suppressed = false`,
    [notificationId],
  );
  if (!n) return;

  const title = vault.decrypt(n.title_enc, n.user_id);
  const body = vault.decrypt(n.body_enc, n.user_id);

  const devices = await db.query<DeviceRow>(
    `SELECT d.* FROM devices d WHERE d.user_id = $1
       AND NOT EXISTS (SELECT 1 FROM deliveries dl WHERE dl.notification_id = $2 AND dl.device_id = d.id AND dl.status = 'sent')`,
    [n.user_id, n.id],
  );

  let transient = 0;
  await Promise.all(
    devices.map(async (d) => {
      const sender = d.platform === "web" ? senders.webpush : senders.fcm;
      if (!sender) return; // channel not configured: nothing to retry
      let outcome: SendOutcome;
      try {
        const msg = await buildMessage(n, d, { title, body, source: n.source_name });
        outcome = await sender.send(d, msg);
      } catch {
        outcome = "failed";
      }
      if (outcome === "gone") {
        await db.query("DELETE FROM devices WHERE id = $1", [d.id]);
        log?.(`device ${d.id.slice(0, 8)} gone, removed`);
        return;
      }
      await db.query(
        `INSERT INTO deliveries (notification_id, device_id, status) VALUES ($1,$2,$3)
         ON CONFLICT (notification_id, device_id) DO UPDATE SET status = EXCLUDED.status`,
        [n.id, d.id, outcome],
      );
      if (outcome === "sent") await db.query("UPDATE devices SET last_used_at = now() WHERE id = $1", [d.id]);
      else transient++;
    }),
  );

  transient += await deliverToChannels(db, senders, n, { title, body, source: n.source_name }, log);

  if (transient > 0) throw new Error(`${transient} delivery target(s) failed, will retry`);
}

/** Discord / email: once per notification per channel, only for the channel's owner. Returns failures. */
async function deliverToChannels(
  db: Db,
  senders: Senders,
  n: NotificationRow,
  c: { title: string; body: string; source: string },
  log?: (msg: string) => void,
): Promise<number> {
  const channels = senders.channels ?? [];
  if (!channels.length) return 0;
  const [user] = await db.query<{ id: string; email: string }>("SELECT id, email FROM users WHERE id = $1", [n.user_id]);
  if (!user) return 0;
  const done = new Set(
    (
      await db.query<{ channel: string }>(
        "SELECT channel FROM channel_deliveries WHERE notification_id = $1 AND status = 'sent'",
        [n.id],
      )
    ).map((r) => r.channel),
  );

  let failed = 0;
  await Promise.all(
    channels
      .filter((ch) => ch.appliesTo(user) && !done.has(ch.kind))
      .map(async (ch) => {
        const outcome = await ch
          .send(user, { id: n.id, priority: n.priority, title: c.title, body: c.body, url: n.url, source: c.source })
          .catch(() => "failed" as const);
        await db.query(
          `INSERT INTO channel_deliveries (notification_id, channel, status) VALUES ($1,$2,$3)
           ON CONFLICT (notification_id, channel) DO UPDATE SET status = EXCLUDED.status`,
          [n.id, ch.kind, outcome],
        );
        log?.(`channel ${ch.kind}: ${outcome} (notification ${n.id.slice(0, 8)})`);
        if (outcome !== "sent") failed++;
      }),
  );
  return failed;
}

async function buildMessage(
  n: NotificationRow,
  d: DeviceRow,
  c: { title: string; body: string; source: string },
): Promise<PushMessage> {
  // Alarm: off => ordinary notification; notification => loud channel; screen => data-only, the app shows a full-screen alarm.
  const alarm = n.alarm && d.alarm_mode !== "off";
  const alarmScreen = alarm && d.alarm_mode === "screen" && d.platform === "android";
  // E2EE only helps on FCM/APNs paths (Google/Apple relay). Web Push is already end-to-end encrypted.
  if (d.public_key && d.platform !== "web") {
    const sealed = await sealJson({ title: c.title, body: c.body, url: n.url, source: c.source }, d.public_key);
    return { id: n.id, priority: n.priority, alarm, alarmScreen, sealed };
  }
  return { id: n.id, priority: n.priority, alarm, alarmScreen, title: c.title, body: c.body, url: n.url, source: c.source };
}
