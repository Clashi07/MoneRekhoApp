import * as Linking from "expo-linking";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import type { NotificationDto } from "@notify-hub/shared";
import { api } from "@/lib/api";
import { timeAgo, useTheme } from "@/lib/theme";
import { Button, Card, T } from "@/lib/ui";

type Page = { items: NotificationDto[]; unread: number; nextCursor: string | null };

export default function Inbox() {
  const c = useTheme();
  const [items, setItems] = useState<NotificationDto[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    const r = await api<Page>("/notifications?limit=30");
    if (r.ok) {
      setItems(r.data.items);
      setCursor(r.data.nextCursor);
      setUnread(r.data.unread);
    }
    setRefreshing(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function more() {
    if (!cursor) return;
    const r = await api<Page>(`/notifications?limit=30&before=${encodeURIComponent(cursor)}`);
    if (r.ok) {
      setItems((p) => [...p, ...r.data.items]);
      setCursor(r.data.nextCursor);
    }
  }

  async function open(n: NotificationDto) {
    if (!n.readAt) {
      await api("/notifications/read", { body: { ids: [n.id] } });
      setItems((p) => p.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)));
      setUnread((u) => Math.max(0, u - 1));
    }
    // The server only ever stores https (or localhost) URLs, but re-check before handing to the OS.
    if (n.url?.startsWith("https://")) void Linking.openURL(n.url);
  }

  return (
    <FlatList
      style={{ backgroundColor: c.bg }}
      contentContainerStyle={{ padding: 12, gap: 10 }}
      data={items}
      keyExtractor={(n) => n.id}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} />}
      onEndReached={more}
      ListHeaderComponent={
        unread > 0 ? (
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <T muted>{unread} unread</T>
            <Button
              title="Mark all read"
              onPress={async () => {
                await api("/notifications/read", { body: { all: true } });
                void load();
              }}
            />
          </View>
        ) : undefined
      }
      ListEmptyComponent={!refreshing ? <T muted>Nothing yet. Add a source and send your first notification.</T> : undefined}
      renderItem={({ item: n }) => (
        <Pressable onPress={() => open(n)} onLongPress={async () => {
          await api(`/notifications/${n.id}`, { method: "DELETE" });
          setItems((p) => p.filter((x) => x.id !== n.id));
        }}>
          <Card>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <T size={12} color={c.brand} bold>
                {n.readAt ? "" : "● "}
                {n.sourceName}
                {n.priority === "high" ? "  !" : ""}
              </T>
              <T size={12} muted>{timeAgo(n.createdAt)}</T>
            </View>
            <T bold>{n.title}</T>
            {n.body ? <T muted>{n.body}</T> : null}
          </Card>
        </Pressable>
      )}
    />
  );
}
