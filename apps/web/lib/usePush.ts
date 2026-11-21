"use client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { api, urlBase64ToUint8Array } from "./api";

export type PushState = "loading" | "unsupported" | "ios-install" | "denied" | "off" | "on" | "not-configured";

type Caps = "ssr" | "unsupported" | "ios-install" | "ok";

function readCaps(): Caps {
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes("Mac") && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return "ios-install"; // iOS only allows web push from the Home Screen
  return supported ? "ok" : "unsupported";
}

const noopSub = () => () => {};
const DEVICE_KEY = "nh.deviceId";
const storedDeviceId = () => {
  try {
    return localStorage.getItem(DEVICE_KEY);
  } catch {
    return null;
  }
};
const storeDeviceId = (id: string | null) => {
  try {
    if (id) localStorage.setItem(DEVICE_KEY, id);
    else localStorage.removeItem(DEVICE_KEY);
  } catch {
    /* ignore */
  }
};

const registerWorker = () => navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });

async function syncWithServer(sub: PushSubscription): Promise<boolean> {
  const r = await api<{ id?: string }>("/devices", {
    body: { platform: "web", name: navigator.userAgent.slice(0, 60), webPush: sub.toJSON() },
  });
  if (r.ok && r.data.id) {
    storeDeviceId(r.data.id);
    return true;
  }
  return false;
}

/** Push opt-in state machine. Never prompts on load: `enable()` must come from a user tap. */
export function usePush() {
  const caps = useSyncExternalStore(noopSub, readCaps, () => "ssr" as Caps);
  const [okState, setState] = useState<PushState>("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const state: PushState =
    caps === "ssr" ? "loading" : caps === "unsupported" ? "unsupported" : caps === "ios-install" ? "ios-install" : okState;

  // Silent re-sync on every load when permission was already granted.
  useEffect(() => {
    if (caps !== "ok") return;
    let cancelled = false;
    (async () => {
      try {
        const reg = await registerWorker();
        await navigator.serviceWorker.ready;
        if (Notification.permission === "denied") return !cancelled && setState("denied");
        if (Notification.permission !== "granted") return !cancelled && setState("off");
        const sub = await reg.pushManager.getSubscription();
        if (!sub) return !cancelled && setState("off");
        await syncWithServer(sub);
        if (!cancelled) setState("on");
      } catch {
        if (!cancelled) setState("off");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [caps]);

  // The service worker asks us to re-sync if the browser rotated the subscription.
  useEffect(() => {
    if (caps !== "ok") return;
    const onMsg = async (e: MessageEvent) => {
      if (e.data?.type !== "resync") return;
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) await syncWithServer(sub);
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, [caps]);

  /** Must be called from a click handler. */
  const enable = useCallback(async (): Promise<boolean> => {
    setBusy(true);
    setError(false);
    try {
      const keyRes = await api<{ publicKey?: string }>("/push/vapid-key");
      if (!keyRes.ok || !keyRes.data.publicKey) {
        setState("not-configured");
        return false;
      }
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setState(perm === "denied" ? "denied" : "off");
        return false;
      }
      const reg = await registerWorker();
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(keyRes.data.publicKey) }));
      if (!(await syncWithServer(sub))) throw new Error("server rejected subscription");
      setState("on");
      return true;
    } catch {
      setError(true);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const disable = useCallback(async () => {
    setBusy(true);
    setError(false);
    try {
      const id = storedDeviceId();
      if (id) await api(`/devices/${id}`, { method: "DELETE" });
      const reg = await navigator.serviceWorker.getRegistration("/");
      await (await reg?.pushManager.getSubscription())?.unsubscribe();
      storeDeviceId(null);
      setState("off");
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }, []);

  return { state, busy, error, enable, disable };
}
