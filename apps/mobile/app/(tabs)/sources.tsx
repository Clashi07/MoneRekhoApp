import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Alert, FlatList, View } from "react-native";
import type { SourceDto } from "@notify-hub/shared";
import { api } from "@/lib/api";
import { timeAgo, useTheme } from "@/lib/theme";
import { Button, Card, Field, T } from "@/lib/ui";

/** Replace a saved site login. Verified with the site first; the old one is kept if the new one fails. */
function UpdateLogin({ id, onDone }: { id: string; onDone: () => void }) {
  const c = useTheme();
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  if (!open) return <Button title="Update password" onPress={() => setOpen(true)} />;
  const save = async () => {
    setBusy(true);
    const r = await api<{ error?: string }>(`/sources/${id}/credentials`, { body: { username: username.trim(), password } });
    setPassword("");
    setBusy(false);
    if (r.ok) {
      setOpen(false);
      setMsg(null);
      onDone();
    } else
      setMsg(
        r.data.error === "login_failed" ? "Rejected by the site. Old login kept." : r.data.error === "too_many_attempts" ? "Too many attempts. Try in an hour." : "Couldn't update. Try again.",
      );
  };
  return (
    <View style={{ gap: 8 }}>
      <Field label="Phone" value={username} onChangeText={setUsername} keyboardType="phone-pad" autoComplete="off" importantForAutofill="no" />
      <Field label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="off" importantForAutofill="no" contextMenuHidden />
      {msg && <T size={12} color={c.danger}>{msg}</T>}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button kind="primary" title="Verify & save" busy={busy} disabled={!username.trim() || !password} onPress={save} />
        <Button title="Cancel" onPress={() => { setOpen(false); setPassword(""); }} />
      </View>
    </View>
  );
}

export default function Sources() {
  const c = useTheme();
  const [sources, setSources] = useState<SourceDto[]>([]);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const r = await api<{ sources: SourceDto[] }>("/sources");
    if (r.ok) setSources(r.data.sources);
    setLoaded(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const confirmDelete = (s: SourceDto) =>
    Alert.alert("Delete source?", `“${s.name}” and all its notifications will be removed.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          await api(`/sources/${s.id}`, { method: "DELETE" });
          void load();
        },
      },
    ]);

  return (
    <FlatList
      style={{ backgroundColor: c.bg }}
      contentContainerStyle={{ padding: 12, gap: 10 }}
      data={sources}
      keyExtractor={(s) => s.id}
      ListHeaderComponent={<Button kind="primary" title="+ Add source" onPress={() => router.push("/add-source")} />}
      ListEmptyComponent={loaded ? <T muted>No sources yet.</T> : undefined}
      renderItem={({ item: s }) => (
        <Card>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <T bold>{s.name}</T>
            {s.disabled ? <T size={12} color={c.danger}>paused</T> : null}
          </View>
          <T size={12} muted>
            {s.type === "site-login" ? "🔒 website login" : s.type} · last seen {s.lastSeenAt ? timeAgo(s.lastSeenAt) : "never"}
          </T>
          {s.status ? (
            <T size={12} color={/failed|unreachable|not available/i.test(s.status) ? c.danger : c.text}>
              {s.status}
            </T>
          ) : null}
          {s.type === "site-login" && <UpdateLogin id={s.id} onDone={load} />}
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Button
              title={s.disabled ? "Resume" : "Pause"}
              onPress={async () => {
                await api(`/sources/${s.id}`, { method: "PATCH", body: { disabled: !s.disabled } });
                void load();
              }}
            />
            <Button title="Delete" kind="danger" onPress={() => confirmDelete(s)} />
          </View>
        </Card>
      )}
    />
  );
}
