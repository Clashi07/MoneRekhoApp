import { useEffect } from "react";
import { AppState, Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { api } from "./api";
import { storage } from "./storage";

/**
 * Firebase-free delivery: while the app process is alive (foreground, or background until Android
 * freezes it) poll the inbox and post each NEW notification as a system notification.
 * When FCM is configured the server pushes instead and this only fills gaps; dedupe by id prevents doubles.
 * A fully closed app still needs FCM.
 */
const SEEN_KEY = "nh.live.lastSeen"; // ISO createdAt of the newest notification already shown
const EVERY_MS = 10_000;

type Item = { id: string; title: string; body: string; sourceName: string; createdAt: string; readAt: string | null; url?: string | null };

// Show banners even while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

const shown = new Set<string>();

async function ensureChannel() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("default", {
    name: "Notifications",
    importance: Notifications.AndroidImportance.HIGH,
  });
}

let inflight: Promise<number> | null = null;

/** Serialized: the timer and the "app became active" check must never run at once (that posted doubles). */
export function checkInboxOnce(): Promise<number> {
  inflight ??= check().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function check(): Promise<number> {
  if (!(await storage.getToken())) return 0;
  const r = await api<{ items?: Item[] }>("/notifications?limit=20");
  if (!r.ok || !r.data.items) return 0;
  const items = r.data.items;
  const last = await SecureStore.getItemAsync(SEEN_KEY);
  const newest = items.reduce((m, i) => (i.createdAt > m ? i.createdAt : m), last ?? "");

  // First run on this phone: remember where we are, don't replay the whole inbox.
  if (!last) {
    if (newest) await SecureStore.setItemAsync(SEEN_KEY, newest);
    return 0;
  }

  // Push registered: the server's FCM push already shows these. Just move the marker (no doubles).
  const pushOn = Boolean(await storage.getDeviceId());
  const fresh = pushOn ? [] : items.filter((i) => i.createdAt > last && !i.readAt && !shown.has(i.id)).reverse();
  for (const i of fresh) {
    shown.add(i.id);
    await Notifications.scheduleNotificationAsync({
      content: { title: i.title, body: i.body ? `${i.sourceName} · ${i.body}` : i.sourceName, data: { id: i.id, url: i.url ?? null } },
      trigger: null,
    });
  }
  if (newest > last) await SecureStore.setItemAsync(SEEN_KEY, newest);
  return fresh.length;
}

/** Mount once at the app root. */
export function useLiveNotifications() {
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        await checkInboxOnce();
      } catch {
        /* offline: try next tick */
      }
      if (!stop) timer = setTimeout(tick, EVERY_MS);
    };
    void (async () => {
      await ensureChannel();
      const perm = await Notifications.getPermissionsAsync();
      if (!perm.granted) await Notifications.requestPermissionsAsync();
      void tick();
    })();
    // Coming back to the foreground: check right away.
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void checkInboxOnce().catch(() => {});
    });
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
      sub.remove();
    };
  }, []);
}
