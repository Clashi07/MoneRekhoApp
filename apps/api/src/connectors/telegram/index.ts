import { safeEqual } from "../../security/tokens";
import { asObj, clip, header, type Connector } from "../types";

/**
 * Telegram bot webhook. Set it once (the secret_token echoes back on every update):
 *   curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
 *     -d url=<ingestUrl> -d secret_token=<source secret>
 */
export const telegram: Connector = {
  type: "telegram",
  auth: "provider",

  verify: ({ secret, headers }) => {
    const got = header(headers, "x-telegram-bot-api-secret-token");
    return !!got && safeEqual(got, secret);
  },

  normalize({ body }) {
    const u = asObj(body);
    const m = asObj(u.message ?? u.channel_post);
    if (!m.chat) return [];
    const name =
      m.chat.title ?? ([m.chat.first_name, m.chat.last_name].filter(Boolean).join(" ") || m.chat.username || "Telegram");
    const media = ["photo", "video", "document", "voice", "sticker", "audio"].find((k) => m[k]);
    const text = m.text ?? m.caption ?? (media ? `[${media}]` : "");
    if (!text) return [];
    const from = m.from?.first_name ? `${m.from.first_name}: ` : "";
    return [
      {
        title: clip(name, 80),
        body: clip(from + text, 300),
        dedupeKey: u.update_id != null ? `tg:${u.update_id}` : undefined,
      },
    ];
  },
};
