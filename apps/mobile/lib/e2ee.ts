import { getRandomBytes } from "expo-crypto";
import { generateKeyPair, open } from "@notify-hub/crypto/portable";
import { storage } from "./storage";

/**
 * Device-side half of the sealed-box E2EE. The server seals with libsodium (@notify-hub/crypto);
 * this uses the pure-JS, byte-compatible implementation (@notify-hub/crypto/portable), so the app
 * needs no native crypto module. Randomness comes from the OS via expo-crypto.
 * The private key is generated here, stored in the OS keystore and never sent anywhere.
 */
export async function ensureKeyPair() {
  const existing = await storage.getKeyPair();
  if (existing) return existing;
  const kp = generateKeyPair(getRandomBytes);
  await storage.setKeyPair(kp);
  return kp;
}

export type SealedContent = { title: string; body: string; url: string | null; source: string };

/** Throws when the blob was not sealed to this device or was tampered with. */
export async function openSealed(sealed: string): Promise<SealedContent> {
  const kp = await storage.getKeyPair();
  if (!kp) throw new Error("no device key");
  return JSON.parse(open(sealed, kp.publicKey, kp.privateKey)) as SealedContent;
}
