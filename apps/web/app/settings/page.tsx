import AppShell from "@/components/AppShell";
import SettingsView from "@/components/SettingsView";

export const metadata = { title: "Settings · MoneRekho" };

export default function SettingsPage() {
  return (
    <AppShell>
      <SettingsView />
    </AppShell>
  );
}
