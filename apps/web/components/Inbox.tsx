"use client";
import { useCallback, useEffect, useState } from "react";
import type { NotificationDto } from "@notify-hub/shared";
import { api, timeAgo } from "@/lib/api";
import { useT } from "@/lib/i18n";

type Page = { items: NotificationDto[]; unread: number; nextCursor: string | null };

export default function Inbox() {
  const { t, lang } = useT();
  const [items, setItems] = useState<NotificationDto[]>([]);
  const [unread, setUnread] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const r = await api<Page>("/notifications?limit=30");
    if (r.ok) {
      setItems(r.data.items);
      setUnread(r.data.unread);
      setCursor(r.data.nextCursor);
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    // Live refresh: the service worker pings open tabs when a push arrives; also refresh on focus.
    const onMsg = (e: MessageEvent) => e.data?.type === "push-received" && load();
    const onVis = () => document.visibilityState === "visible" && load();
    navigator.serviceWorker?.addEventListener("message", onMsg);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearTimeout(first);
      navigator.serviceWorker?.removeEventListener("message", onMsg);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [load]);

  async function more() {
    if (!cursor) return;
    const r = await api<Page>(`/notifications?limit=30&before=${encodeURIComponent(cursor)}`);
    if (r.ok) {
      setItems((prev) => [...prev, ...r.data.items]);
      setCursor(r.data.nextCursor);
    }
  }

  async function open(n: NotificationDto) {
    if (!n.readAt) {
      await api("/notifications/read", { body: { ids: [n.id] } });
      load();
    }
  }

  return (
    <section className="card">
      <div className="row-between" style={{ marginBottom: 4 }}>
        <h2 style={{ margin: 0 }}>
          {t("inbox")} {unread > 0 && <span className="badge-count">{unread}</span>}
        </h2>
        {unread > 0 && (
          <button
            className="btn btn-sm"
            onClick={async () => {
              await api("/notifications/read", { body: { all: true } });
              load();
            }}
          >
            {t("markAll")}
          </button>
        )}
      </div>

      {loaded && items.length === 0 && <p className="muted">{t("empty")}</p>}

      {items.map((n) => {
        const body = (
          <>
            <div className="row-between">
              <span className="row" style={{ gap: 6 }}>
                {!n.readAt && <span className="dot" aria-label="unread" />}
                <span className="chip">{n.sourceName}</span>
                {n.priority === "high" && <span className="chip status-bad">!</span>}
              </span>
              <span className="muted">{timeAgo(n.createdAt, lang)}</span>
            </div>
            <div className="item-title" style={{ marginTop: 6 }}>
              {n.title}
            </div>
            {n.body && <div className="item-body">{n.body}</div>}
          </>
        );
        return (
          <div key={n.id} className="item">
            {n.url ? (
              <a href={n.url} target="_blank" rel="noopener noreferrer" style={{ color: "inherit", textDecoration: "none", display: "block" }} onClick={() => open(n)}>
                {body}
              </a>
            ) : (
              <div onClick={() => open(n)}>{body}</div>
            )}
            <button
              className="btn btn-sm btn-danger"
              style={{ marginTop: 8 }}
              onClick={async () => {
                await api(`/notifications/${n.id}`, { method: "DELETE" });
                load();
              }}
            >
              {t("delete")}
            </button>
          </div>
        );
      })}

      {cursor && (
        <button className="btn" style={{ width: "100%", marginTop: 8 }} onClick={more}>
          {t("loadMore")}
        </button>
      )}
    </section>
  );
}
