import { z } from "zod";

const bool = (def: boolean) =>
  z
    .enum(["true", "false"])
    .default(def ? "true" : "false")
    .transform((v) => v === "true");

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().optional(),
  DATA_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, "DATA_ENCRYPTION_KEY must be 32 bytes, base64"),
  WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  PUBLIC_API_URL: z.string().url().default("http://localhost:4000"),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  FIREBASE_SERVICE_ACCOUNT_JSON: z.string().optional(),
  /**
   * Account-level channels (Discord, email) are mirrored for ONE account only: the hub may have other
   * users and their notifications must never land in your Discord / mailbox. Required to enable either.
   */
  CHANNELS_OWNER_EMAIL: z.string().email().optional(),
  /** https://discord.com/api/webhooks/<id>/<token> (Discord channel → Integrations → Webhooks). */
  DISCORD_WEBHOOK_URL: z.string().url().optional(),
  /** smtps://user:pass@smtp.example.com:465  (Gmail: smtps://you%40gmail.com:<app-password>@smtp.gmail.com:465) */
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  /** Where mail goes. Default: the owner account's own email. */
  MAIL_TO: z.string().email().optional(),
  /** Khabo Ki?'s PUBLIC Supabase settings (shipped in its web bundle). Enables the "site-login" Khabo Ki? source. */
  KHABOKI_SUPABASE_URL: z.string().url().optional(),
  KHABOKI_SUPABASE_ANON_KEY: z.string().optional(),
  /** Notifications older than this many days are deleted by the daily housekeeping (min 7). */
  RETENTION_DAYS: z.coerce.number().int().min(7).max(3650).default(90),
  /** Ping our own public /health so a free host does not put the server (and the lunch watcher) to sleep. */
  KEEP_ALIVE: bool(true),
  /** Defaults to PUBLIC_API_URL in production. */
  KEEP_ALIVE_URL: z.string().url().optional(),
  RUN_WORKERS: bool(true),
  ALLOW_SIGNUP: bool(true),
  /** Set true when running behind a reverse proxy so req.ip is the real client (rate limits depend on it). */
  TRUST_PROXY: bool(false),
});

export type Config = z.infer<typeof EnvSchema>;

/** Treats empty strings (`KEY=` lines in .env) as unset. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ""));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    // Names + state only, never values: lets a host log show "empty" vs "missing" vs "set".
    const state = (k: string) => (env[k] === undefined ? "missing" : env[k] === "" ? "EMPTY" : "set");
    const seen = Object.keys(EnvSchema.shape)
      .map((k) => `${k}=${state(k)}`)
      .join(", ");
    throw new Error(`Invalid environment:\n${issues}\nSettings seen by this process: ${seen}\nTotal env vars: ${Object.keys(env).length}`);
  }
  return parsed.data;
}
