import type { DeviceRow } from "../db/rows";

/** What gets handed to a push provider. Either plaintext fields or one sealed (E2EE) blob. */
export type PushMessage = {
  id: string;
  priority: "low" | "normal" | "high";
  /** Ring like an alarm (Android: the app's loud "alarm" channel). Not secret, so it is sent even for sealed messages. */
  alarm?: boolean;
  /**
   * With `alarm`: send a data-only push so the app itself rings and shows a full-screen alarm. Only for devices
   * whose app said it can (alarm_mode = 'screen'); everyone else gets a normal notification block.
   */
  alarmScreen?: boolean;
  /** Plaintext path */
  title?: string;
  body?: string;
  url?: string | null;
  source?: string;
  /** E2EE path: base64url sealed box of JSON {title, body, url, source}. */
  sealed?: string;
};

export type SendOutcome = "sent" | "gone" | "failed";

export interface PushSender {
  send(device: DeviceRow, msg: PushMessage): Promise<SendOutcome>;
}

/** Plaintext message for account-level channels (Discord, email). These never carry E2EE payloads. */
export type ChannelMessage = {
  id: string;
  priority: "low" | "normal" | "high";
  title: string;
  body: string;
  url: string | null;
  source: string;
};

export type ChannelUser = { id: string; email: string };

/**
 * A channel that is not tied to a device: one Discord webhook, one SMTP relay.
 * `appliesTo` scopes it to its owner, so another account on the same hub is never mirrored into it.
 */
export interface ChannelSender {
  readonly kind: "discord" | "email";
  appliesTo(user: ChannelUser): boolean;
  send(user: ChannelUser, msg: ChannelMessage): Promise<"sent" | "failed">;
}

export type Senders = { fcm?: PushSender; webpush?: PushSender; channels?: ChannelSender[] };
