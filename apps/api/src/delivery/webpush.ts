import { sendNotification } from "web-push";
import type { DeviceRow } from "../db/rows";
import type { PushMessage, PushSender, SendOutcome } from "./types";

const PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
];

/**
 * The server POSTs to whatever endpoint a client registers, so only real push services are accepted
 * (otherwise a client could make the server call arbitrary hosts: SSRF).
 */
export function isAllowedPushEndpoint(raw: string, extraHosts: string[] = []): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  if (extraHosts.includes(host)) return true;
  return PUSH_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
}

export type VapidConfig = { publicKey: string; privateKey: string; subject: string };

/** Browser/PWA push. Web Push payloads are already encrypted end-to-end to the browser (RFC 8291). */
export class WebPushSender implements PushSender {
  constructor(private vapid: VapidConfig) {
    if (!/^(mailto:|https:\/\/)/.test(vapid.subject)) throw new Error("VAPID_SUBJECT must start with mailto: or https://");
  }

  async send(device: DeviceRow, msg: PushMessage): Promise<SendOutcome> {
    if (!device.wp_endpoint || !device.wp_p256dh || !device.wp_auth) return "gone";
    // Browsers get plaintext inside the standard encrypted envelope; `sealed` is for FCM/APNs devices.
    const payload = JSON.stringify({
      id: msg.id,
      title: msg.title ?? "New notification",
      body: msg.body ?? "",
      url: msg.url ?? "/",
      app: msg.source ?? "",
    });
    try {
      await sendNotification(
        { endpoint: device.wp_endpoint, keys: { p256dh: device.wp_p256dh, auth: device.wp_auth } },
        payload,
        {
          TTL: 86_400,
          urgency: msg.priority === "high" ? "high" : msg.priority === "low" ? "low" : "normal",
          timeout: 10_000,
          vapidDetails: { subject: this.vapid.subject, publicKey: this.vapid.publicKey, privateKey: this.vapid.privateKey },
        },
      );
      return "sent";
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      return status === 404 || status === 410 ? "gone" : "failed";
    }
  }
}
