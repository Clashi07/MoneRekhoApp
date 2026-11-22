import { Platform } from "react-native";
import { requireNativeModule } from "expo";

type Native = {
  canUseFullScreenIntent(): boolean;
  openFullScreenIntentSettings(): void;
};

const native: Native | null = Platform.OS === "android" ? requireNativeModule<Native>("AlarmScreen") : null;

/** Android-only. The full-screen alarm itself is native (modules/alarm-screen/android); JS only checks / asks for permission. */
export const AlarmScreen = {
  supported: native !== null,
  canUseFullScreenIntent: () => native?.canUseFullScreenIntent() ?? false,
  openFullScreenIntentSettings: () => native?.openFullScreenIntentSettings(),
};
