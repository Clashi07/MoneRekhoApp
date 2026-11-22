import "../lib/background"; // defines the sealed-push headless task at app start
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { syncAlarmMode } from "@/lib/alarm";
import { AuthProvider } from "@/lib/auth";
import { ensureChannels } from "@/lib/channels";
import { watchTokenRefresh } from "@/lib/push";
import { useLiveNotifications } from "@/lib/live";

export default function RootLayout() {
  useLiveNotifications();
  // The server's alarm push targets the "alarm" channel, which must exist on the phone before it arrives.
  useEffect(() => {
    void ensureChannels().catch(() => {});
    void syncAlarmMode().catch(() => {});
    return watchTokenRefresh(); // Google rotates push tokens now and then: tell the server
  }, []);
  return (
    <AuthProvider>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false }} />
    </AuthProvider>
  );
}
