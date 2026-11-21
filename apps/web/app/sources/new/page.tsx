import AppShell from "@/components/AppShell";
import NewSource from "@/components/NewSource";

export const metadata = { title: "Add source · MoneRekho" };

export default function NewSourcePage() {
  return (
    <AppShell>
      <NewSource />
    </AppShell>
  );
}
