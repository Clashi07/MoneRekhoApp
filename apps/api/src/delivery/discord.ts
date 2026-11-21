import type { ChannelMessage, ChannelSender, ChannelUser } from "./types";

const ALLOWED_HOSTS = new Set(["discord.com", "discordapp.com", "canary.discord.com", "ptb.discord.com"]);

/** Only real Discord webhook URLs: this value is fetched server-side, so it must not be an SSRF vector. */
export function isDiscordWebhookUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && ALLOWED_HOSTS.has(u.hostname) && /^\/api\/webhooks\/\d+\/[\w-]+$/.test(u.pathname);
  } catch {
    return false;
  }
}

const COLOR = { low: 0x9ca3af, normal: 0x4f46e5, high: 0xef4444 } as const;
const clamp = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Posts each notification to one Discord channel through an incoming webhook. */
export class DiscordSender implements ChannelSender {
  readonly kind = "discord" as const;

  constructor(
    private webhookUrl: string,
    private ownerEmail: string,
    private http: typeof fetch = fetch,
  ) {
    if (!isDiscordWebhookUrl(webhookUrl)) throw new Error("DISCORD_WEBHOOK_URL is not a Discord webhook URL");
  }

  appliesTo(user: ChannelUser) {
    return user.email.toLowerCase() === this.ownerEmail.toLowerCase();
  }

  /** Exposed for tests. */
  buildPayload(msg: ChannelMessage) {
    return {
      username: "MoneRekho",
      // Notification text comes from outside: never let it ping @everyone / roles / users.
      allowed_mentions: { parse: [] as string[] },
      embeds: [
        {
          title: clamp(msg.title, 256),
          description: clamp(msg.body, 4000) || undefined,
          url: msg.url ?? undefined,
          color: COLOR[msg.priority],
          footer: { text: msg.source },
        },
      ],
    };
  }

  async send(_user: ChannelUser, msg: ChannelMessage): Promise<"sent" | "failed"> {
    try {
      const res = await this.http(this.webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(this.buildPayload(msg)),
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      });
      // 204 = delivered. 429 (rate limited) and 5xx are retried by the queue.
      return res.ok ? "sent" : "failed";
    } catch {
      return "failed";
    }
  }
}
