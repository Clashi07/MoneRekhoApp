import type { NormalizedNotification, SourceType } from "@notify-hub/shared";

export type Headers = Record<string, string | string[] | undefined>;

export type ConnectorCtx = {
  headers: Headers;
  rawBody: Buffer;
  /** Parsed JSON body ({} when empty). */
  body: unknown;
  /** The source's decrypted secret (HMAC key / provider signing secret / shared token). */
  secret: string;
  now: number;
};

export class PayloadError extends Error {}

export interface Connector {
  type: SourceType;
  /**
   *  - "token":    caller proves itself with the source bearer token or an X-NotifyHub-Signature (handled by the route)
   *  - "provider": the service signs its own webhooks; `verify` checks that native signature
   *  - "poll":     no inbound webhook; a worker pulls (url-monitor)
   */
  auth: "token" | "provider" | "poll";
  verify?(ctx: ConnectorCtx): boolean;
  /** Protocol handshakes (Slack url_verification, GitHub ping). Runs AFTER verify. */
  handshake?(ctx: ConnectorCtx): { status: number; body: unknown } | null;
  normalize(ctx: ConnectorCtx): NormalizedNotification[];
}

export const header = (h: Headers, name: string): string | undefined => {
  const v = h[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
};

export const clip = (s: unknown, n: number): string => {
  const t = typeof s === "string" ? s : s == null ? "" : String(s);
  const flat = t.replace(/\s+/g, " ").trim();
  return flat.length > n ? flat.slice(0, n - 1) + "…" : flat;
};

export const asObj = (v: unknown): Record<string, any> => (v && typeof v === "object" ? (v as Record<string, any>) : {});
