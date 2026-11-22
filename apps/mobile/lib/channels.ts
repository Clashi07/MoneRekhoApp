import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

/** Channel id the server targets (fcm.ts) for alarm notifications. Keep both in sync. */
export const ALARM_CHANNEL = "alarm";

/**
 * Android notification channels. A channel's sound/importance is frozen once created, so changing the
 * alarm needs a new channel id. Safe to call often.
 *
 *  - default: normal heads-up notification.
 *  - alarm:   the 30 s beeping alarm.wav on the ALARM audio stream (so it rings even in silent/vibrate
 *             mode and under Do Not Disturb's default "alarms" exception), strong vibration, shows on the
 *             lock screen. `bypassDnd` only takes effect if the user granted Do Not Disturb access.
 *
 * Android plays a channel sound once (it is not looped), hence the long sound file.
 */
export async function ensureChannels(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("default", {
    name: "Notifications",
    importance: Notifications.AndroidImportance.HIGH,
  });
  await Notifications.setNotificationChannelAsync(ALARM_CHANNEL, {
    name: "Alarm (lunch menu)",
    description: "Rings loudly like an alarm when something urgent arrives, e.g. today's Khabo Ki lunch menu.",
    importance: Notifications.AndroidImportance.MAX,
    sound: "alarm.wav",
    audioAttributes: {
      usage: Notifications.AndroidAudioUsage.ALARM,
      contentType: Notifications.AndroidAudioContentType.SONIFICATION,
      flags: { enforceAudibility: true, requestHardwareAudioVideoSynchronization: false },
    },
    vibrationPattern: [0, 800, 400, 800, 400, 800, 400, 800],
    enableVibrate: true,
    enableLights: true,
    lightColor: "#FF4F46E5",
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    bypassDnd: true,
  });
}
