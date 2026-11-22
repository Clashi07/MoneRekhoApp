import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { ALARM_CHANNEL, ensureChannels } from "./channels";
import { openSealed } from "./e2ee";

/**
 * E2EE pushes arrive as data-only messages carrying one opaque `sealed` blob (the server and FCM never
 * see the text). This headless task opens it with the key from the keystore and posts the real
 * notification locally. Imported once from app/_layout.tsx so it is defined at app start.
 */
const TASK = "NH_SEALED_PUSH";

TaskManager.defineTask<Record<string, unknown>>(TASK, async ({ data, error }) => {
  if (error || !data) return;
  try {
    const root = (data.data ?? data) as Record<string, unknown>;
    const nested = typeof root.dataString === "string" ? (JSON.parse(root.dataString) as Record<string, unknown>) : {};
    const sealed = (root.sealed ?? nested.sealed) as string | undefined;
    if (!sealed) return; // plain push: the OS already displayed it
    const c = await openSealed(sealed);
    const alarm = (root.alarm ?? nested.alarm) === "1";
    if (alarm) await ensureChannels();
    await Notifications.scheduleNotificationAsync({
      content: { title: c.title, body: c.body, data: { url: c.url } },
      trigger: alarm ? { channelId: ALARM_CHANNEL } : null,
    });
  } catch {
    // Wrong key / tampered blob: show nothing rather than something misleading.
  }
});

void Notifications.registerTaskAsync(TASK).catch(() => {});
