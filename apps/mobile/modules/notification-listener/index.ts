import { Platform } from "react-native";
import { requireNativeModule } from "expo";

export type InstalledApp = { packageName: string; label: string };

type Native = {
  isAvailable(): boolean;
  isAccessGranted(): boolean;
  openAccessSettings(): void;
  configure(ingestUrl: string, token: string, packages: string[]): void;
  clear(): void;
  getConfiguredPackages(): string[];
  getInstalledApps(): Promise<InstalledApp[]>;
};

const native: Native | null = Platform.OS === "android" ? requireNativeModule<Native>("NotificationListener") : null;

/** Android-only. On iOS every call is a harmless no-op (iOS has no API to read other apps' notifications). */
export const NotificationListener = {
  /** False on iOS and in the "lite" build, which leaves the listener service out (see android/build.gradle). */
  supported: native?.isAvailable() ?? false,
  isAccessGranted: () => native?.isAccessGranted() ?? false,
  openAccessSettings: () => native?.openAccessSettings(),
  configure: (ingestUrl: string, token: string, packages: string[]) => native?.configure(ingestUrl, token, packages),
  clear: () => native?.clear(),
  getConfiguredPackages: () => native?.getConfiguredPackages() ?? [],
  getInstalledApps: async (): Promise<InstalledApp[]> => (await native?.getInstalledApps()) ?? [],
};
