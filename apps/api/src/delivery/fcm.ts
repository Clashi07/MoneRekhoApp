import { JWT } from "google-auth-library";
import type { DeviceRow } from "../db/rows";
import type { PushMessage, PushSender, SendOutcome } from "./types";

type ServiceAccount = { project_id: string; client_email: string; private_key: string };

/**
 * Android + iOS push through Firebase Cloud Messaging HTTP v1.
 *
 *  - Plain device:   a `notification` block so the OS shows it even when the app is killed.
 *  - Sealed device:  data-only message carrying one opaque `sealed` blob (FCM/Google never sees the text).
 *                    Android: the app's headless task opens it and posts the local notification.
 *                    iOS: needs a Notification Service Extension (mutable-content) to decrypt before display.
 */
export class FcmSender implements PushSender {
  private jwt: JWT;
  private endpoint: string;

  constructor(sa: ServiceAccount, private http: typeof fetch = fetch) {
    this.jwt = new JWT({
      email: sa.client_email,
      key: sa.private_key,
      scopes: ["https://www.googleapis.com/auth/firebase.messaging"],
    });
    this.endpoint = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
  }

  static fromJson(json: string): FcmSender {
    const sa = JSON.parse(json) as ServiceAccount;
    if (!sa.project_id || !sa.client_email || !sa.private_key) throw new Error("invalid Firebase service account JSON");
    return new FcmSender(sa);
  }

  /** Exposed for tests. */
  buildMessage(token: string, msg: PushMessage) {
    const high = msg.priority === "high";
    const data: Record<string, string> = { id: msg.id };
    if (msg.alarm) data.alarm = "1";
    // Full-screen alarm: data-only (no notification block), so the app's own FCM service runs even when the app is
    // closed and can ring + take over the screen. Plain text rides in data; sealed stays opaque (the app shows generic text).
    const screen = Boolean(msg.alarm && msg.alarmScreen);
    if (msg.sealed) {
      data.sealed = msg.sealed;
    } else {
      data.url = msg.url ?? "";
      data.source = msg.source ?? "";
      if (screen) {
        data.title = msg.title ?? "New notification";
        data.body = msg.body ?? "";
      }
    }
    return {
      message: {
        token,
        data,
        ...(msg.sealed || screen ? {} : { notification: { title: msg.title ?? "New notification", body: msg.body ?? "" } }),
        android: {
          priority: high || msg.alarm ? "HIGH" : "NORMAL",
          ttl: "86400s",
          // "alarm" is a channel the app creates (loud alarm sound, alarm volume). If an old app lacks it,
          // Android falls back to its default channel: still a normal notification, never lost.
          ...(msg.alarm && !msg.sealed && !screen ? { notification: { channel_id: "alarm" } } : {}),
        },
        apns: {
          headers: { "apns-priority": high ? "10" : "5" },
          payload: { aps: msg.sealed ? { "mutable-content": 1, alert: { title: "New notification", body: "" } } : { sound: "default" } },
        },
      },
    };
  }

  async send(device: DeviceRow, msg: PushMessage): Promise<SendOutcome> {
    if (!device.push_token) return "gone";
    try {
      const { token } = await this.jwt.getAccessToken();
      const res = await this.http(this.endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(this.buildMessage(device.push_token, msg)),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return "sent";
      const text = await res.text().catch(() => "");
      // 404 / UNREGISTERED = app uninstalled or token rotated: stop sending to it.
      if (res.status === 404 || text.includes("UNREGISTERED")) return "gone";
      return "failed";
    } catch {
      return "failed";
    }
  }
}
