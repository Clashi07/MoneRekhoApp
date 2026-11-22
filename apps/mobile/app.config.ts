import fs from "node:fs";
import type { ExpoConfig } from "expo/config";

// google-services.json comes from your Firebase project (Project settings > Android app). It is
// gitignored; without it the app still builds but cannot receive FCM push.
const googleServices = "./google-services.json";

const config: ExpoConfig = {
  name: "MoneRekho",
  slug: "monerekho",
  scheme: "monerekho",
  version: "0.1.0",
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  android: {
    package: "com.monerekho.app",
    adaptiveIcon: { foregroundImage: "./assets/adaptive-icon.png", backgroundColor: "#4f46e5" },
    googleServicesFile: fs.existsSync(googleServices) ? googleServices : undefined,
    permissions: ["POST_NOTIFICATIONS"],
    // No adb/cloud backup of app data (the session token lives there).
    allowBackup: false,
  },
  ios: { bundleIdentifier: "com.monerekho.app", supportsTablet: false },
  plugins: [
    "expo-router",
    "./plugins/release-signing.js",
    "expo-secure-store",
    // alarm.wav -> android res/raw: the sound of the "alarm" notification channel (lib/channels.ts).
    ["expo-notifications", { icon: "./assets/notification-icon.png", color: "#4f46e5", sounds: ["./assets/alarm.wav"] }],
  ],
  experiments: { typedRoutes: true },
};

export default config;
