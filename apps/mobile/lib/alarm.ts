import type { AlarmMode } from "@notify-hub/shared";
import { api } from "./api";
import { storage } from "./storage";

/**
 * Lunch alarm switch -> what the server sends THIS phone:
 *   on  => "screen": data-only push, the app rings and shows a full-screen alarm (modules/alarm-screen)
 *   off => "off":    alarms arrive as ordinary notifications
 * (Phones that never ran this build stay on "notification": a loud notification, no full screen.)
 */
export const alarmModeFor = (on: boolean): AlarmMode => (on ? "screen" : "off");

/** Tell the server how this phone wants alarms. False when it could not (offline) so the UI can say so. */
export async function pushAlarmMode(on: boolean): Promise<boolean> {
  const deviceId = await storage.getDeviceId();
  if (!deviceId) return true; // not registered yet: registerForPush sends the mode
  const r = await api(`/devices/${deviceId}`, { method: "PATCH", body: { alarmMode: alarmModeFor(on) } });
  return r.ok;
}

/** App start: make the server's idea of this phone match the saved switch (also upgrades phones from older builds). */
export async function syncAlarmMode(): Promise<void> {
  if (!(await storage.getToken())) return;
  await pushAlarmMode(await storage.isAlarmOn());
}
