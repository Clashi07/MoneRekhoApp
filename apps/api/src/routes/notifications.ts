import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { MarkRead, type NotificationDto } from "@notify-hub/shared";
import type { NotificationRow, SourceRow } from "../db/rows";
import { recordNotification } from "../services/notify";
import { authenticate } from "./auth";

type Joined = NotificationRow & { source_name: string; source_type: NotificationDto["sourceType"] };

const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z.string().datetime().optional(),
  unread: z.enum(["1", "true"]).optional(),
  sourceId: z.string().uuid().optional(),
});

export async function notificationRoutes(app: FastifyInstance) {
  const { db, vault } = app.deps;

  app.get("/v1/notifications", { preHandler: authenticate }, async (req) => {
    const q = ListQuery.parse(req.query);
    const userId = req.user!.id;
    const params: unknown[] = [userId, q.limit + 1];
    let where = "n.user_id = $1 AND n.deleted_at IS NULL";
    if (q.before) {
      params.push(q.before);
      where += ` AND n.created_at < $${params.length}`;
    }
    if (q.unread) where += " AND n.read_at IS NULL";
    if (q.sourceId) {
      params.push(q.sourceId);
      where += ` AND n.source_id = $${params.length}`;
    }
    const rows = await db.query<Joined>(
      `SELECT n.*, s.name AS source_name, s.type AS source_type FROM notifications n
       JOIN sources s ON s.id = n.source_id WHERE ${where} ORDER BY n.created_at DESC LIMIT $2`,
      params,
    );
    const page = rows.slice(0, q.limit);
    const items: NotificationDto[] = page.map((n) => ({
      id: n.id,
      sourceId: n.source_id,
      sourceName: n.source_name,
      sourceType: n.source_type,
      title: vault.decrypt(n.title_enc, n.user_id),
      body: vault.decrypt(n.body_enc, n.user_id),
      url: n.url,
      priority: n.priority,
      createdAt: n.created_at.toISOString(),
      readAt: n.read_at?.toISOString() ?? null,
    }));
    const [{ unread }] = await db.query<{ unread: number }>(
      "SELECT count(*)::int AS unread FROM notifications WHERE user_id = $1 AND deleted_at IS NULL AND read_at IS NULL",
      [userId],
    );
    return {
      items,
      unread,
      nextCursor: rows.length > q.limit ? page[page.length - 1]!.created_at.toISOString() : null,
    };
  });

  app.post("/v1/notifications/read", { preHandler: authenticate }, async (req) => {
    const body = MarkRead.parse(req.body);
    if (body.all) {
      await db.query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL", [req.user!.id]);
    } else {
      await db.query(
        "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2::uuid[])",
        [req.user!.id, body.ids],
      );
    }
    return { ok: true };
  });

  /**
   * "Test alarm" button in the app: sends the signed-in user ONE alarm notification (through the real
   * path: stored, pushed to their phones, mirrored to their channels) so they can check volume / Do Not
   * Disturb before the real lunch alarm. Attached to the user's own newest source (a notification needs one).
   * Limited to one per minute.
   */
  app.post("/v1/notifications/test-alarm", { preHandler: authenticate }, async (req, reply) => {
    const userId = req.user!.id;
    const [recent] = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND dedupe_key LIKE 'test-alarm:%' AND created_at > now() - interval '1 minute'",
      [userId],
    );
    if (recent!.n > 0) return reply.code(429).send({ error: "too_many", message: "Wait a minute before testing again." });
    const [source] = await db.query<SourceRow>(
      "SELECT * FROM sources WHERE user_id = $1 ORDER BY (type = 'site-login') DESC, created_at DESC LIMIT 1",
      [userId],
    );
    if (!source) return reply.code(409).send({ error: "no_source", message: "Add a source first, then test the alarm." });
    const r = await recordNotification(app.deps, source, {
      title: "Test alarm ⏰",
      body: "If this rang loudly, your lunch alarm works. Swipe it away to stop it.",
      priority: "high",
      alarm: true,
      dedupeKey: `test-alarm:${Date.now()}`,
    });
    return { ok: true, id: r?.id ?? null, delivered: r?.delivered ?? false };
  });

  /** Soft delete: the dedupe key stays reserved so a re-sent event doesn't resurrect it. */
  app.delete("/v1/notifications/:id", { preHandler: authenticate }, async (req, reply) => {
    const id = z.string().uuid().safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: "not_found" });
    const rows = await db.query(
      "UPDATE notifications SET deleted_at = now() WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL RETURNING id",
      [id.data, req.user!.id],
    );
    return rows[0] ? { ok: true } : reply.code(404).send({ error: "not_found" });
  });
}
