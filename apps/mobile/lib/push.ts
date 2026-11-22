import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { alarmModeFor } from "./alarm";
import { api } from "./api";
import { ensureChannels } from "./channels";
import { ensureKeyPair } from "./e2ee";
import { storage } from "./storage";

export type PushResult = "ok" | "denied" | "unsupported" | "error";

/** Short reason for the last failed registration (e.g. Firebase not configured). Never contains tokens. */
let lastPushError: string | null = null;
export const getLastPushError = () => lastPushError;

/**
 * Registers this phone with the hub. Must be called from a user action (permission prompt).
 *
 * Android: the device token is an FCM registration token, which the API sends to via FCM HTTP v1.
 * iOS: Expo returns an APNs token, but the API talks to FCM, so iOS needs Firebase Messaging wired
 * in first (see docs/mobile.md). Until then iOS reports "unsupported" instead of silently failing.
 */
export async function registerForPush(): Promise<PushResult> {
  if (Platform.OS !== "android") return "unsupported";
  try {
    await ensureChannels();
    const perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return "denied";

    const { data: pushToken } = await Notifications.getDevicePushTokenAsync();
    const e2ee = await storage.isE2eeOn();
    const publicKey = e2ee ? (await ensureKeyPair()).publicKey : undefined;

    const r = await api<{ id?: string }>("/devices", {
      body: {
        platform: "android",
        name: deviceName(),
        pushToken: String(pushToken),
        alarmMode: alarmModeFor(await storage.isAlarmOn()),
        ...(publicKey ? { publicKey } : {}),
      },
    });
    if (!r.ok || !r.data.id) return "error";
    await storage.setDeviceId(r.data.id);
    await storage.setPushOff(false);
    lastPushError = null;
    return "ok";
  } catch (e) {
    lastPushError = (e instanceof Error ? e.message : String(e)).slice(0, 160);
    return "error";
  }
}

/** "Infinix X6725", "samsung SM-A525F": so Settings can tell the phones of one account apart. */
function deviceName(): string {
  const c = (Platform.constants ?? {}) as { Brand?: string; Model?: string };
  return [c.Brand, c.Model].filter(Boolean).join(" ").slice(0, 60) || "Android phone";
}

/**
 * Runs whenever someone is signed in. A phone only receives pushes and alarms once it is registered with the
 * server, and signing in alone does not do that, so register this phone (asks for notification permission on
 * Android 13+) unless it already is or the user switched notifications off on purpose.
 */
export async function ensurePushRegistered(): Promise<PushResult> {
  if (Platform.OS !== "android") return "unsupported";
  if (await storage.isPushOff()) return "ok";
  const id = await storage.getDeviceId();
  if (id) {
    const r = await api<{ devices?: { id: string }[] }>("/devices");
    if (!r.ok) return "error"; // offline: try again at the next start
    if (r.data.devices?.some((d) => d.id === id)) return "ok";
    await storage.clearDeviceId(); // the server no longer knows this phone
  }
  return registerForPush();
}

export async function unregisterPush() {
  await storage.setPushOff(true); // the user chose this: ensurePushRegistered must not undo it
  const id = await storage.getDeviceId();
  if (id) await api(`/devices/${id}`, { method: "DELETE" });
  await storage.clearDeviceId();
}

/** FCM rotates tokens occasionally: re-register silently so the server never holds a stale one. */
export function watchTokenRefresh(): () => void {
  const sub = Notifications.addPushTokenListener(async () => {
    if (await storage.getDeviceId()) await registerForPush();
  });
  return () => sub.remove();
}
