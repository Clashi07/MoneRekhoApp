import { z } from "zod";

/* ------------------------------ primitives ------------------------------ */

export const SourceType = z.enum(["generic", "github", "telegram", "slack", "gmail", "url-monitor", "site-login"]);
export type SourceType = z.infer<typeof SourceType>;

export const Priority = z.enum(["low", "normal", "high"]);
export type Priority = z.infer<typeof Priority>;

/** base64url (no padding) 32-byte X25519 public key, as produced by @notify-hub/crypto. */
export const PublicKeySchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "invalid public key");

/** https only (http allowed for localhost in dev). Click targets must never be javascript:/data: etc. */
export const HttpUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    try {
      const u = new URL(v);
      if (u.protocol === "https:") return true;
      return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
    } catch {
      return false;
    }
  }, "must be an https URL");

/* ------------------------------- ingest -------------------------------- */

export const IngestPayload = z.strictObject({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().max(500).default(""),
  url: HttpUrl.optional(),
  priority: Priority.default("normal"),
  dedupeKey: z.string().trim().min(1).max(128).optional(),
});
export type IngestPayload = z.infer<typeof IngestPayload>;

/** What every connector normalizes to before storage. */
export type NormalizedNotification = {
  title: string;
  body: string;
  url?: string;
  priority?: Priority;
  dedupeKey?: string;
  /** Ring the phone like an alarm (loud, alarm volume, long) instead of a normal notification sound. Set by trusted adapters only. */
  alarm?: boolean;
};

/* ------------------------------- sources -------------------------------- */

export const UrlMonitorConfig = z.strictObject({
  url: HttpUrl,
  kind: z.enum(["rss", "page"]),
  intervalMinutes: z.number().int().min(5).max(1440).default(30),
});
export type UrlMonitorConfig = z.infer<typeof UrlMonitorConfig>;

/** Sites MoneRekho can log in to on the user's behalf. Each needs a dedicated adapter on the server. */
export const SiteId = z.enum(["khabo-ki"]);
export type SiteId = z.infer<typeof SiteId>;
export const SITES: Record<SiteId, { label: string; usernameLabel: string; usernameHint: string }> = {
  "khabo-ki": { label: "Khabo Ki?", usernameLabel: "Phone", usernameHint: "01XXXXXXXXX" },
};

export const SiteLoginConfig = z.strictObject({
  site: SiteId,
  intervalMinutes: z.number().int().min(5).max(1440).default(5),
  /** While a notice is unread (and still open): remind this often... */
  remindEveryMinutes: z.number().int().min(10).max(240).default(30),
  /** ...at most this many times. 0 = never remind. */
  maxReminders: z.number().int().min(0).max(10).default(3),
});
export type SiteLoginConfig = z.infer<typeof SiteLoginConfig>;

/** Login for a site-login source. Write-only: the API stores it encrypted and never returns it. */
export const SiteCredentials = z.strictObject({
  username: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(200),
});
export type SiteCredentials = z.infer<typeof SiteCredentials>;

export const CreateSource = z.strictObject({
  type: SourceType,
  name: z.string().trim().min(1).max(60),
  /** Optional: provider-issued secret (e.g. Slack signing secret). Generated when omitted. */
  secret: z.string().min(8).max(256).optional(),
  config: z.record(z.string(), z.unknown()).default({}),
  /** site-login only. */
  credentials: SiteCredentials.optional(),
});
export type CreateSource = z.infer<typeof CreateSource>;

export const SourceDto = z.object({
  id: z.string().uuid(),
  type: SourceType,
  name: z.string(),
  config: z.record(z.string(), z.unknown()),
  disabled: z.boolean(),
  createdAt: z.string(),
  lastSeenAt: z.string().nullable(),
  /** Poller sources: last check result in plain words ("No menu yet", "Login failed: update your password"). */
  status: z.string().nullable().optional(),
});
export type SourceDto = z.infer<typeof SourceDto>;

/** Returned ONCE on create / rotate. Secrets are never retrievable afterwards. */
export const SourceSecretsDto = z.object({
  token: z.string().nullable(),
  secret: z.string(),
  ingestUrl: z.string().nullable(),
});
export type SourceSecretsDto = z.infer<typeof SourceSecretsDto>;

/* ---------------------------- notifications ----------------------------- */

export const NotificationDto = z.object({
  id: z.string().uuid(),
  sourceId: z.string().uuid(),
  sourceName: z.string(),
  sourceType: SourceType,
  title: z.string(),
  body: z.string(),
  url: z.string().nullable(),
  priority: Priority,
  createdAt: z.string(),
  readAt: z.string().nullable(),
});
export type NotificationDto = z.infer<typeof NotificationDto>;

export const MarkRead = z
  .strictObject({
    ids: z.array(z.string().uuid()).min(1).max(200).optional(),
    all: z.literal(true).optional(),
  })
  .refine((v) => Boolean(v.ids) !== Boolean(v.all), "provide ids or all");

/* -------------------------------- devices ------------------------------- */

/** How a phone wants alarm notifications: loud notification (default), full-screen alarm, or off. */
export const AlarmMode = z.enum(["off", "notification", "screen"]);
export type AlarmMode = z.infer<typeof AlarmMode>;

export const UpdateDevice = z.strictObject({ alarmMode: AlarmMode });
export type UpdateDevice = z.infer<typeof UpdateDevice>;

export const RegisterDevice = z
  .strictObject({
    alarmMode: AlarmMode.optional(),
    platform: z.enum(["android", "ios", "web"]),
    name: z.string().trim().max(60).optional(),
    /** FCM registration token (android/ios). */
    pushToken: z.string().min(20).max(4096).optional(),
    /** Browser PushSubscription (web). */
    webPush: z
      .strictObject({
        endpoint: z.string().url().max(1000),
        expirationTime: z.number().nullable().optional(),
        keys: z.strictObject({ p256dh: z.string().min(10).max(200), auth: z.string().min(10).max(100) }),
      })
      .optional(),
    /** Opt in to sealed (end-to-end encrypted) push payloads for this device. */
    publicKey: PublicKeySchema.optional(),
  })
  .refine((d) => (d.platform === "web" ? !!d.webPush && !d.pushToken : !!d.pushToken && !d.webPush), {
    message: "web needs webPush; android/ios need pushToken",
  });
export type RegisterDevice = z.infer<typeof RegisterDevice>;

/* --------------------------------- rules -------------------------------- */

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const Rule = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("mute-source"), sourceId: z.string().uuid() }),
  z.strictObject({
    type: z.literal("keyword"),
    mode: z.enum(["include", "exclude"]),
    terms: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
    sourceId: z.string().uuid().optional(),
  }),
  z.strictObject({
    type: z.literal("quiet-hours"),
    start: HHMM,
    end: HHMM,
    /** Minutes east of UTC, e.g. Bangladesh = 360. */
    tzOffsetMinutes: z.number().int().min(-720).max(840),
    allowHighPriority: z.boolean().default(true),
  }),
]);
export type Rule = z.infer<typeof Rule>;

export const RuleDto = z.object({ id: z.string().uuid(), rule: Rule, createdAt: z.string() });
export type RuleDto = z.infer<typeof RuleDto>;

/* --------------------------------- auth --------------------------------- */

export const Signup = z.strictObject({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(10).max(128),
  name: z.string().trim().max(60).optional(),
});
export const Login = z.strictObject({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
});

export const UserDto = z.object({
  id: z.string().uuid(),
  email: z.string(),
  name: z.string().nullable(),
});
export type UserDto = z.infer<typeof UserDto>;

/* ------------------------------ setup help ------------------------------ */

/** Shell line-continuation character (a single backslash). */
const CONT = "\\";

/** Ready-to-paste setup instructions for each connector, built from the one-time secrets. */
export function howTo(type: SourceType, s: SourceSecretsDto): string {
  const url = s.ingestUrl ?? "";
  switch (type) {
    case "generic":
      return [
        `curl -X POST ${url} ${CONT}`,
        `  -H "Authorization: Bearer ${s.token}" ${CONT}`,
        `  -H "Content-Type: application/json" ${CONT}`,
        `  -d '{"title":"Hello","body":"From my script","url":"https://example.com"}'`,
      ].join("\n");
    case "github":
      return `GitHub repo > Settings > Webhooks > Add webhook
  Payload URL:  ${url}
  Content type: application/json
  Secret:       ${s.secret}
  Events:       push, pull requests, issues, workflow runs, releases`;
    case "telegram":
      return [
        `curl "https://api.telegram.org/bot<YOUR_BOT_TOKEN>/setWebhook" ${CONT}`,
        `  -d url=${url} ${CONT}`,
        `  -d secret_token=${s.secret}`,
      ].join("\n");
    case "slack":
      return `Slack app > Event Subscriptions > Request URL:
  ${url}
Subscribe to: message.channels, app_mention
(The signing secret you entered is used to verify Slack.)`;
    case "gmail":
      return `Google Apps Script (time-driven trigger) POSTs each new mail to:
  ${url}
with header  Authorization: Bearer ${s.token}
body {from, subject, snippet, messageId, link}. See docs/connectors.md.`;
    case "url-monitor":
      return "Nothing to configure: the server checks this URL on its own and notifies you.";
    case "site-login":
      return "Nothing to configure: the server logs in with your saved (encrypted) login and notifies you.";
  }
}
