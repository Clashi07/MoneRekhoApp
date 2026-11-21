import { z } from "zod";
import { clip, PayloadError, type Connector } from "../types";

/**
 * Gmail via a Google Apps Script forwarder (no OAuth app, no Pub/Sub, no scopes granted to this server).
 * The script runs inside the user's own Google account on a time trigger and POSTs each new thread:
 *   { from, subject, snippet, messageId, link? }  with `Authorization: Bearer <source token>`.
 * See docs/connectors.md for the ~15-line script.
 */
const Mail = z.object({
  from: z.string().max(300),
  subject: z.string().max(500).default(""),
  snippet: z.string().max(2000).default(""),
  messageId: z.string().min(1).max(200),
  link: z.string().url().max(500).optional(),
});

export const gmail: Connector = {
  type: "gmail",
  auth: "token",
  normalize({ body }) {
    const m = Mail.safeParse(body);
    if (!m.success) throw new PayloadError("invalid payload");
    const { from, subject, snippet, messageId, link } = m.data;
    return [
      {
        title: clip(subject || "(no subject)", 120),
        body: clip(`${from} — ${snippet}`, 300),
        url: link?.startsWith("https://") ? link : undefined,
        dedupeKey: `gmail:${messageId}`,
      },
    ];
  },
};
