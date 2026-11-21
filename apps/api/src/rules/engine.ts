import type { Priority, Rule } from "@notify-hub/shared";

export type RuleContext = {
  sourceId: string;
  title: string;
  body: string;
  priority: Priority;
  now: Date;
};

export type Decision = { deliver: true } | { deliver: false; reason: string };

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return h * 60 + m;
};

/** Is `now` (shifted by tzOffset) inside [start, end)? Handles windows that wrap past midnight (22:00-07:00). */
export function inQuietHours(now: Date, start: string, end: string, tzOffsetMinutes: number): boolean {
  const utcMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  const local = (((utcMin + tzOffsetMinutes) % 1440) + 1440) % 1440;
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (s === e) return false;
  return s < e ? local >= s && local < e : local >= s || local < e;
}

const hit = (text: string, terms: string[]) => {
  const t = text.toLowerCase();
  return terms.some((x) => t.includes(x.toLowerCase()));
};

/**
 * Decide whether a notification should PUSH. It is always stored in the inbox; rules only gate delivery.
 * Order: mute > exclude keywords > include keywords > quiet hours.
 */
export function evaluateRules(rules: Rule[], ctx: RuleContext): Decision {
  const text = `${ctx.title}\n${ctx.body}`;

  for (const r of rules) {
    if (r.type === "mute-source" && r.sourceId === ctx.sourceId) return { deliver: false, reason: "muted" };
  }
  for (const r of rules) {
    if (r.type === "keyword" && r.mode === "exclude" && (!r.sourceId || r.sourceId === ctx.sourceId) && hit(text, r.terms)) {
      return { deliver: false, reason: "excluded-keyword" };
    }
  }
  const includes = rules.filter(
    (r): r is Extract<Rule, { type: "keyword" }> => r.type === "keyword" && r.mode === "include" && (!r.sourceId || r.sourceId === ctx.sourceId),
  );
  if (includes.length > 0 && !includes.some((r) => hit(text, r.terms))) return { deliver: false, reason: "no-included-keyword" };

  for (const r of rules) {
    if (r.type === "quiet-hours" && inQuietHours(ctx.now, r.start, r.end, r.tzOffsetMinutes)) {
      if (r.allowHighPriority && ctx.priority === "high") continue;
      return { deliver: false, reason: "quiet-hours" };
    }
  }
  return { deliver: true };
}
