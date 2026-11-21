import { verifySlack } from "../../security/hmac";
import { asObj, clip, type Connector } from "../types";

/**
 * Slack Events API. Create a Slack app > Event Subscriptions > Request URL = <ingestUrl>
 * Subscribe to `message.channels` / `app_mention`. When creating this source, paste Slack's
 * *Signing Secret* as the source secret.
 */
export const slack: Connector = {
  type: "slack",
  auth: "provider",

  verify: ({ secret, rawBody, headers, now }) =>
    verifySlack(secret, rawBody, headers["x-slack-request-timestamp"], headers["x-slack-signature"], now),

  handshake: ({ body }) => {
    const b = asObj(body);
    return b.type === "url_verification" && typeof b.challenge === "string" ? { status: 200, body: { challenge: b.challenge } } : null;
  },

  normalize({ body }) {
    const b = asObj(body);
    if (b.type !== "event_callback") return [];
    const e = asObj(b.event);
    if (e.bot_id || e.subtype) return []; // our own / other bots' posts, edits, joins...
    if (e.type !== "message" && e.type !== "app_mention") return [];
    const text = clip(e.text, 300);
    if (!text) return [];
    return [
      {
        title: e.type === "app_mention" ? "Slack: you were mentioned" : "Slack message",
        body: text,
        dedupeKey: b.event_id ? `slack:${b.event_id}` : undefined,
      },
    ];
  },
};
