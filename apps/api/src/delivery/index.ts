import fs from "node:fs";
import type { Config } from "../config";
import { DiscordSender } from "./discord";
import { EmailSender } from "./email";
import { FcmSender } from "./fcm";
import type { ChannelSender, Senders } from "./types";
import { WebPushSender } from "./webpush";

/** Channels are optional: an unconfigured one is simply skipped (and reported at startup). */
export function createSenders(config: Config, log: (m: string) => void = () => {}): Senders {
  const senders: Senders = {};

  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = config;
  if (publicKey && privateKey && subject) senders.webpush = new WebPushSender({ publicKey, privateKey, subject });
  else log("web push disabled (set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT)");

  const fb = config.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (fb) {
    // Accept the JSON inline or a path to the downloaded key file.
    const json = fb.trim().startsWith("{") ? fb : fs.readFileSync(fb, "utf8");
    senders.fcm = FcmSender.fromJson(json);
  } else log("fcm disabled (set FIREBASE_SERVICE_ACCOUNT_JSON)");

  const owner = config.CHANNELS_OWNER_EMAIL;
  const channels: ChannelSender[] = [];
  if (config.DISCORD_WEBHOOK_URL) {
    if (owner) channels.push(new DiscordSender(config.DISCORD_WEBHOOK_URL, owner));
    else log("discord disabled: DISCORD_WEBHOOK_URL is set but CHANNELS_OWNER_EMAIL is not");
  } else log("discord disabled (set DISCORD_WEBHOOK_URL + CHANNELS_OWNER_EMAIL)");
  if (config.SMTP_URL) {
    if (owner && config.MAIL_FROM) channels.push(new EmailSender(config.SMTP_URL, config.MAIL_FROM, owner, undefined, config.MAIL_TO));
    else log("email disabled: SMTP_URL is set but CHANNELS_OWNER_EMAIL or MAIL_FROM is not");
  } else log("email disabled (set SMTP_URL + MAIL_FROM + CHANNELS_OWNER_EMAIL)");
  if (channels.length) senders.channels = channels;

  return senders;
}

export * from "./types";
