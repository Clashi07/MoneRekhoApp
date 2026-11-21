/**
 * End-to-end encryption helpers (libsodium).
 *
 *  - Device keypair: X25519 (crypto_box). The PRIVATE key never leaves the device.
 *  - seal(): anonymous sealed box. Anyone holding only the public key (the server) can encrypt TO a
 *    device; only that device can open it. Used for push payloads so FCM/APNs/network only see ciphertext.
 *  - wrapPrivateKey(): passphrase-protected backup of the private key (argon2id + secretbox) so a user
 *    can restore E2EE on a new phone. The server may store the wrapped blob but cannot read it.
 *
 * All binary values are encoded as base64url without padding.
 */
import _sodium from "libsodium-wrappers-sumo";

let ready: Promise<typeof _sodium> | undefined;
async function sodium() {
  ready ??= _sodium.ready.then(() => _sodium);
  return ready;
}

const V = () => _sodium.base64_variants.URLSAFE_NO_PADDING;
const enc = (u8: Uint8Array) => _sodium.to_base64(u8, V());
const dec = (s: string) => _sodium.from_base64(s, V());

export const PUBLIC_KEY_REGEX = /^[A-Za-z0-9_-]{43}$/;
export const isValidPublicKey = (s: string) => PUBLIC_KEY_REGEX.test(s);

export type KeyPair = { publicKey: string; privateKey: string };

export async function generateKeyPair(): Promise<KeyPair> {
  const s = await sodium();
  const kp = s.crypto_box_keypair();
  return { publicKey: enc(kp.publicKey), privateKey: enc(kp.privateKey) };
}

/** Encrypt `plaintext` so only the holder of the matching private key can read it. */
export async function seal(plaintext: string | Uint8Array, recipientPublicKey: string): Promise<string> {
  const s = await sodium();
  if (!isValidPublicKey(recipientPublicKey)) throw new Error("invalid recipient public key");
  const msg = typeof plaintext === "string" ? s.from_string(plaintext) : plaintext;
  return enc(s.crypto_box_seal(msg, dec(recipientPublicKey)));
}

export async function sealJson(value: unknown, recipientPublicKey: string): Promise<string> {
  return seal(JSON.stringify(value), recipientPublicKey);
}

/** Open a sealed box. Throws if the ciphertext was not sealed to this keypair or was tampered with. */
export async function open(sealed: string, publicKey: string, privateKey: string): Promise<string> {
  const s = await sodium();
  const out = s.crypto_box_seal_open(dec(sealed), dec(publicKey), dec(privateKey));
  return s.to_string(out);
}

export async function openJson<T = unknown>(sealed: string, publicKey: string, privateKey: string): Promise<T> {
  return JSON.parse(await open(sealed, publicKey, privateKey)) as T;
}

async function deriveKey(passphrase: string, salt: Uint8Array) {
  const s = await sodium();
  return s.crypto_pwhash(
    s.crypto_secretbox_KEYBYTES,
    passphrase,
    salt,
    s.crypto_pwhash_OPSLIMIT_MODERATE,
    s.crypto_pwhash_MEMLIMIT_MODERATE,
    s.crypto_pwhash_ALG_ARGON2ID13,
  );
}

/** Passphrase-wrap a private key for backup / new-device restore. Format: v1.<salt|nonce|ciphertext>. */
export async function wrapPrivateKey(privateKey: string, passphrase: string): Promise<string> {
  const s = await sodium();
  const salt = s.randombytes_buf(s.crypto_pwhash_SALTBYTES);
  const key = await deriveKey(passphrase, salt);
  const nonce = s.randombytes_buf(s.crypto_secretbox_NONCEBYTES);
  const ct = s.crypto_secretbox_easy(dec(privateKey), nonce, key);
  const all = new Uint8Array(salt.length + nonce.length + ct.length);
  all.set(salt, 0);
  all.set(nonce, salt.length);
  all.set(ct, salt.length + nonce.length);
  return `v1.${enc(all)}`;
}

export async function unwrapPrivateKey(blob: string, passphrase: string): Promise<string> {
  const s = await sodium();
  if (!blob.startsWith("v1.")) throw new Error("unsupported key blob");
  const all = dec(blob.slice(3));
  const salt = all.slice(0, s.crypto_pwhash_SALTBYTES);
  const nonce = all.slice(salt.length, salt.length + s.crypto_secretbox_NONCEBYTES);
  const ct = all.slice(salt.length + nonce.length);
  const key = await deriveKey(passphrase, salt);
  return enc(s.crypto_secretbox_open_easy(ct, nonce, key));
}
