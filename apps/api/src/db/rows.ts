import type { SourceType } from "@notify-hub/shared";

export type UserRow = { id: string; email: string; name: string | null; password_hash: string; created_at: Date };

export type SourceRow = {
  id: string;
  user_id: string;
  type: SourceType;
  name: string;
  token_hash: string;
  secret_enc: string;
  config: Record<string, unknown>;
  state: Record<string, unknown>;
  disabled: boolean;
  created_at: Date;
  last_seen_at: Date | null;
  last_polled_at: Date | null;
};

export type DeviceRow = {
  id: string;
  user_id: string;
  platform: "android" | "ios" | "web";
  name: string | null;
  push_token: string | null;
  wp_endpoint: string | null;
  wp_p256dh: string | null;
  wp_auth: string | null;
  public_key: string | null;
  alarm_mode: "off" | "notification" | "screen";
  created_at: Date;
  last_used_at: Date | null;
};

export type NotificationRow = {
  id: string;
  user_id: string;
  source_id: string;
  title_enc: string;
  body_enc: string;
  url: string | null;
  priority: "low" | "normal" | "high";
  dedupe_key: string | null;
  alarm: boolean;
  suppressed: boolean;
  suppress_reason: string | null;
  created_at: Date;
  read_at: Date | null;
  deleted_at: Date | null;
};
