import { Platform } from "react-native";
import { requireNativeModule } from "expo";

type Native = {
  canUseFullScreenIntent(): boolean;
  openFullScreenIntentSettings(): void;
  lastAlarmLog(): string;
};

const native: Native | null = Platform.OS === "android" ? requireNativeModule<Native>("AlarmScreen") : null;

/** Android-only. The full-screen alarm itself is native (modules/alarm-screen/android); JS only checks / asks for permission. */
export const AlarmScreen = {
  supported: native !== null,
  canUseFullScreenIntent: () => native?.canUseFullScreenIntent() ?? false,
  openFullScreenIntentSettings: () => native?.openFullScreenIntentSettings(),
  /** Newest first, one line per step of the last alarms. Empty before any alarm rang. */
  lastAlarmLog: () => native?.lastAlarmLog?.() ?? "",
};
