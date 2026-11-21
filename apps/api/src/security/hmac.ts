import crypto from "node:crypto";

export const hmacHex = (secret: string, data: Buffer | string, algo: "sha256" | "sha1" = "sha256") =>
  crypto.createHmac(algo, secret).update(data).digest("hex");

/** Constant-time compare of two hex strings. Different lengths => false (no throw). */
export function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

const TOLERANCE_SEC = 300;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** GitHub: `X-Hub-Signature-256: sha256=<hex hmac of raw body>`. */
export function verifyGithub(secret: string, rawBody: Buffer, header: string | string[] | undefined): boolean {
  const h = first(header);
  if (!h?.startsWith("sha256=")) return false;
  return safeEqualHex(h.slice(7), hmacHex(secret, rawBody));
}

/** Slack: `v0=` + hex HMAC of `v0:<timestamp>:<raw body>`, timestamp within 5 minutes (replay guard). */
export function verifySlack(
  secret: string,
  rawBody: Buffer,
  timestamp: string | string[] | undefined,
  signature: string | string[] | undefined,
  nowMs = Date.now(),
): boolean {
  const ts = first(timestamp);
  const sig = first(signature);
  if (!ts || !sig || !/^\d{9,12}$/.test(ts)) return false;
  if (Math.abs(nowMs / 1000 - Number(ts)) > TOLERANCE_SEC) return false;
  const expected = "v0=" + hmacHex(secret, `v0:${ts}:${rawBody.toString("utf8")}`);
  return safeEqualHex(sig, expected);
}

/**
 * NotifyHub-signed requests for your own scripts (no bearer token on the wire):
 *   X-NotifyHub-Signature: t=<unix seconds>,v1=<hex hmac-sha256(secret, `${t}.${rawBody}`)>
 */
export function verifyNotifyHub(
  secret: string,
  rawBody: Buffer,
  header: string | string[] | undefined,
  nowMs = Date.now(),
): boolean {
  const h = first(header);
  if (!h) return false;
  const parts = Object.fromEntries(h.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const t = parts.t;
  const v1 = parts.v1;
  if (!t || !v1 || !/^\d{9,12}$/.test(t)) return false;
  if (Math.abs(nowMs / 1000 - Number(t)) > TOLERANCE_SEC) return false;
  return safeEqualHex(v1, hmacHex(secret, `${t}.${rawBody.toString("utf8")}`));
}

/** Helper for callers/tests that need to produce a valid X-NotifyHub-Signature value. */
export function signNotifyHub(secret: string, rawBody: string, nowMs = Date.now()): string {
  const t = Math.floor(nowMs / 1000);
  return `t=${t},v1=${hmacHex(secret, `${t}.${rawBody}`)}`;
}
