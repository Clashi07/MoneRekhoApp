import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Rule, type RuleDto } from "@notify-hub/shared";
import { authenticate } from "./auth";

const MAX_RULES_PER_USER = 50;

export async function ruleRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.get("/v1/rules", { preHandler: authenticate }, async (req) => {
    const rows = await db.query<{ id: string; data: unknown; created_at: Date }>(
      "SELECT id, data, created_at FROM rules WHERE user_id = $1 ORDER BY created_at",
      [req.user!.id],
    );
    const rules = rows.flatMap((r): RuleDto[] => {
      const p = Rule.safeParse(r.data);
      return p.success ? [{ id: r.id, rule: p.data, createdAt: r.created_at.toISOString() }] : [];
    });
    return { rules };
  });

  app.post("/v1/rules", { preHandler: authenticate }, async (req, reply) => {
    const rule = Rule.parse(req.body);
    const userId = req.user!.id;
    const [{ n }] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM rules WHERE user_id = $1", [userId]);
    if (n! >= MAX_RULES_PER_USER) return reply.code(409).send({ error: "too_many_rules" });

    // A rule may only reference the caller's own sources.
    if ("sourceId" in rule && rule.sourceId) {
      const own = await db.query("SELECT 1 FROM sources WHERE id = $1 AND user_id = $2", [rule.sourceId, userId]);
      if (!own[0]) return reply.code(400).send({ error: "unknown_source" });
    }
    const [row] = await db.query<{ id: string }>("INSERT INTO rules (user_id, data) VALUES ($1, $2::jsonb) RETURNING id", [
      userId,
      JSON.stringify(rule),
    ]);
    return reply.code(201).send({ id: row!.id });
  });

  app.delete("/v1/rules/:id", { preHandler: authenticate }, async (req, reply) => {
    const id = z.string().uuid().safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: "not_found" });
    const rows = await db.query("DELETE FROM rules WHERE id = $1 AND user_id = $2 RETURNING id", [id.data, req.user!.id]);
    return rows[0] ? { ok: true } : reply.code(404).send({ error: "not_found" });
  });
}
