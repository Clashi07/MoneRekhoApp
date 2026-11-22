import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { RegisterDevice, UpdateDevice } from "@notify-hub/shared";
import { isAllowedPushEndpoint } from "../delivery/webpush";
import { authenticate } from "./auth";

const MAX_DEVICES_PER_USER = 20;

export async function deviceRoutes(app: FastifyInstance) {
  const { db, config } = app.deps;

  /** Public: lets the web app fetch the VAPID key at runtime instead of baking it into the bundle. */
  app.get("/v1/push/vapid-key", async (_req, reply) =>
    config.VAPID_PUBLIC_KEY ? { publicKey: config.VAPID_PUBLIC_KEY } : reply.code(503).send({ error: "webpush_not_configured" }),
  );

  app.get("/v1/devices", { preHandler: authenticate }, async (req) => {
    const rows = await db.query(
      "SELECT id, platform, name, public_key IS NOT NULL AS e2ee, alarm_mode AS \"alarmMode\", created_at, last_used_at FROM devices WHERE user_id = $1 ORDER BY created_at DESC",
      [req.user!.id],
    );
    return { devices: rows };
  });

  /** Register / refresh this phone or browser. Idempotent per push token / subscription endpoint. */
  app.post("/v1/devices", { preHandler: authenticate }, async (req, reply) => {
    const body = RegisterDevice.parse(req.body);
    const userId = req.user!.id;

    if (body.webPush && !isAllowedPushEndpoint(body.webPush.endpoint)) return reply.code(400).send({ error: "invalid_endpoint" });

    const [{ n }] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM devices WHERE user_id = $1", [userId]);
    const key = body.pushToken ?? body.webPush!.endpoint;
    const [existing] = await db.query<{ id: string; user_id: string }>(
      "SELECT id, user_id FROM devices WHERE push_token = $1 OR wp_endpoint = $1",
      [key],
    );
    if (!existing && n! >= MAX_DEVICES_PER_USER) return reply.code(409).send({ error: "too_many_devices" });

    // A token that moved to another account (shared phone, re-login) is re-owned by the current user.
    const rows = await db.query<{ id: string }>(
      existing
        ? `UPDATE devices SET user_id=$1, platform=$2, name=COALESCE($3,name), wp_p256dh=$5, wp_auth=$6, public_key=$7,
             alarm_mode=COALESCE($8::text, alarm_mode), last_used_at=now()
           WHERE id=$4 RETURNING id`
        : `INSERT INTO devices (user_id, platform, name, push_token, wp_endpoint, wp_p256dh, wp_auth, public_key, alarm_mode)
           VALUES ($1,$2,$3,$4,$8,$5,$6,$7,COALESCE($9::text, 'notification')) RETURNING id`,
      existing
        ? [userId, body.platform, body.name ?? null, existing.id, body.webPush?.keys.p256dh ?? null, body.webPush?.keys.auth ?? null, body.publicKey ?? null, body.alarmMode ?? null]
        : [userId, body.platform, body.name ?? null, body.pushToken ?? null, body.webPush?.keys.p256dh ?? null, body.webPush?.keys.auth ?? null, body.publicKey ?? null, body.webPush?.endpoint ?? null, body.alarmMode ?? null],
    );
    return reply.code(existing ? 200 : 201).send({ id: rows[0]!.id });
  });

  /** Settings > Lunch alarm switch: change how THIS device wants alarms. */
  app.patch("/v1/devices/:id", { preHandler: authenticate }, async (req, reply) => {
    const id = z.string().uuid().safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: "not_found" });
    const body = UpdateDevice.parse(req.body);
    const rows = await db.query(
      "UPDATE devices SET alarm_mode = $3 WHERE id = $1 AND user_id = $2 RETURNING id",
      [id.data, req.user!.id, body.alarmMode],
    );
    return rows[0] ? { ok: true, alarmMode: body.alarmMode } : reply.code(404).send({ error: "not_found" });
  });

  app.delete("/v1/devices/:id", { preHandler: authenticate }, async (req, reply) => {
    const id = z.string().uuid().safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: "not_found" });
    const rows = await db.query("DELETE FROM devices WHERE id = $1 AND user_id = $2 RETURNING id", [id.data, req.user!.id]);
    return rows[0] ? { ok: true } : reply.code(404).send({ error: "not_found" });
  });
}
