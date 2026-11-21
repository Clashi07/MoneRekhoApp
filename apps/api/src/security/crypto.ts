import crypto from "node:crypto";

/**
 * Encryption at rest (AES-256-GCM). Used for notification title/body and source secrets.
 * `aad` binds a ciphertext to its owner (user id / source id) so rows can't be swapped between owners.
 *
 * NOTE: this is server-side encryption, not E2EE: the server holds the key. True end-to-end
 * confidentiality for push payloads is provided by sealed boxes in @notify-hub/crypto.
 *
 * Format: v1.<iv>.<tag>.<ciphertext>  (base64url)
 */
export type Vault = {
  encrypt(plain: string, aad: string): string;
  decrypt(blob: string, aad: string): string;
};

export function createVault(keyBase64: string): Vault {
  const key = Buffer.from(keyBase64, "base64");
  if (key.length !== 32) throw new Error("vault key must be 32 bytes");
  return {
    encrypt(plain, aad) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv("aes-256-gcm", key, iv);
      c.setAAD(Buffer.from(aad));
      const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
      return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
    },
    decrypt(blob, aad) {
      const [v, iv, tag, ct] = blob.split(".");
      if (v !== "v1" || !iv || !tag || ct === undefined) throw new Error("bad ciphertext");
      const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
      d.setAAD(Buffer.from(aad));
      d.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
    },
  };
}
