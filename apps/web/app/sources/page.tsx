import AppShell from "@/components/AppShell";
import SourcesList from "@/components/SourcesList";

export const metadata = { title: "Sources · MoneRekho" };

export default function SourcesPage() {
  return (
    <AppShell>
      <SourcesList />
    </AppShell>
  );
}
