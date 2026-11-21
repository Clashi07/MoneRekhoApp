/**
 * Pure-JS, WASM-free, native-module-free implementation of the DEVICE side of the sealed-box scheme:
 * key generation and opening. Used by the React Native app (no libsodium native build, which does not
 * compile on Windows) and byte-compatible with libsodium's crypto_box_seal (see crypto.test.ts, which
 * checks both directions against libsodium).
 *
 * Construction (libsodium crypto_box_seal):
 *   sealed = epk(32) || crypto_box(msg, nonce = BLAKE2b-24(epk || recipient_pk), recipient_pk, esk)
 *   where crypto_box = X25519 + HSalsa20 + XSalsa20-Poly1305 (tweetnacl `box`).
 *
 * Randomness is injected: React Native has no global crypto.getRandomValues, so the caller passes
 * `expo-crypto`'s getRandomBytes (or node:crypto in tests). Nothing here ever reads a global PRNG.
 */
import nacl from "tweetnacl";
import { blake2b } from "@noble/hashes/blake2.js";

export type RandomBytes = (n: number) => Uint8Array;
export type KeyPair = { publicKey: string; privateKey: string };

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const LOOKUP: Record<string, number> = Object.fromEntries([...ALPHABET].map((c, i) => [c, i]));

/** base64url, no padding (same encoding as @notify-hub/crypto). Buffer/atob-free so it runs on Hermes. */
export function toBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[(n >> 18) & 63]! + ALPHABET[(n >> 12) & 63]!;
    if (i + 1 < bytes.length) out += ALPHABET[(n >> 6) & 63]!;
    if (i + 2 < bytes.length) out += ALPHABET[n & 63]!;
  }
  return out;
}

export function fromBase64Url(s: string): Uint8Array {
  const clean = s.replace(/=+$/, "");
  if (clean.length % 4 === 1) throw new Error("invalid base64url");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buf = 0;
  let bits = 0;
  let j = 0;
  for (const ch of clean) {
    const v = LOOKUP[ch];
    if (v === undefined) throw new Error("invalid base64url");
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[j++] = (buf >> bits) & 0xff;
    }
  }
  return out;
}

/** X25519 keypair. The private key is 32 bytes from the injected RNG. */
export function generateKeyPair(random: RandomBytes): KeyPair {
  const sk = random(32);
  if (sk.length !== 32) throw new Error("rng returned wrong length");
  const kp = nacl.box.keyPair.fromSecretKey(sk);
  return { publicKey: toBase64Url(kp.publicKey), privateKey: toBase64Url(kp.secretKey) };
}

const sealNonce = (epk: Uint8Array, pk: Uint8Array) => {
  const input = new Uint8Array(64);
  input.set(epk, 0);
  input.set(pk, 32);
  return blake2b(input, { dkLen: nacl.box.nonceLength });
};

/** Open a libsodium-compatible sealed box. Throws on wrong key or tampering. */
export function open(sealed: string, publicKey: string, privateKey: string): string {
  const all = fromBase64Url(sealed);
  const pk = fromBase64Url(publicKey);
  const sk = fromBase64Url(privateKey);
  if (all.length < 32 + nacl.box.overheadLength || pk.length !== 32 || sk.length !== 32) throw new Error("invalid sealed box");
  const epk = all.subarray(0, 32);
  const plain = nacl.box.open(all.subarray(32), sealNonce(epk, pk), epk, sk);
  if (!plain) throw new Error("decryption failed");
  return new TextDecoder().decode(plain);
}

export function openJson<T = unknown>(sealed: string, publicKey: string, privateKey: string): T {
  return JSON.parse(open(sealed, publicKey, privateKey)) as T;
}

/** Seal to a public key (the API does this with libsodium; this exists for tests and symmetry). */
export function seal(plaintext: string, recipientPublicKey: string, random: RandomBytes): string {
  const pk = fromBase64Url(recipientPublicKey);
  if (pk.length !== 32) throw new Error("invalid recipient public key");
  const eph = nacl.box.keyPair.fromSecretKey(random(32));
  const box = nacl.box(new TextEncoder().encode(plaintext), sealNonce(eph.publicKey, pk), pk, eph.secretKey);
  const out = new Uint8Array(32 + box.length);
  out.set(eph.publicKey, 0);
  out.set(box, 32);
  return toBase64Url(out);
}
