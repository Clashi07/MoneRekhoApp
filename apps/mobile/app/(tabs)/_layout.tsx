import { Redirect, Tabs } from "expo-router";
import { Text } from "react-native";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";

// Emoji icons: no icon-font dependency, and they render identically on every Android skin.
const icon = (glyph: string) =>
  function TabIcon({ focused }: { focused: boolean }) {
    return <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.55 }}>{glyph}</Text>;
  };

export default function TabsLayout() {
  const c = useTheme();
  const { status } = useAuth();
  if (status === "anon") return <Redirect href="/login" />;
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: c.surface },
        headerTitleStyle: { color: c.text },
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.border },
        tabBarActiveTintColor: c.brand,
        tabBarInactiveTintColor: c.muted,
      }}
    >
      <Tabs.Screen name="inbox" options={{ title: "Inbox", tabBarLabel: "Inbox", tabBarIcon: icon("🔔") }} />
      <Tabs.Screen name="sources" options={{ title: "Sources", tabBarLabel: "Sources", tabBarIcon: icon("🔌") }} />
      <Tabs.Screen name="settings" options={{ title: "Settings", tabBarLabel: "Settings", tabBarIcon: icon("⚙️") }} />
    </Tabs>
  );
}
