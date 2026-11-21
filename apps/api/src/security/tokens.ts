import crypto from "node:crypto";

export const sha256Hex = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** Opaque, high-entropy bearer token. Only its SHA-256 is ever stored. */
export function generateToken(prefix: "nh_src" | "nh_ses"): string {
  return `${prefix}_${crypto.randomBytes(32).toString("base64url")}`;
}

/** Provider/HMAC secret shown to the user once (hex, 256-bit). */
export const generateSecret = () => crypto.randomBytes(32).toString("hex");

/** Constant-time string comparison that tolerates different lengths. */
export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function bearerToken(header: string | string[] | undefined): string | null {
  const h = Array.isArray(header) ? header[0] : header;
  const m = h ? /^Bearer\s+(\S{10,300})$/i.exec(h) : null;
  return m ? m[1]! : null;
}
