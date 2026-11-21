import "../lib/background"; // defines the sealed-push headless task at app start
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { AuthProvider } from "@/lib/auth";
import { useLiveNotifications } from "@/lib/live";

export default function RootLayout() {
  useLiveNotifications();
  return (
    <AuthProvider>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false }} />
    </AuthProvider>
  );
}
