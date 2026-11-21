"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { SourceDto, SourceSecretsDto } from "@notify-hub/shared";
import { api, timeAgo } from "@/lib/api";
import { useT, type Key } from "@/lib/i18n";
import SecretsPanel from "./SecretsPanel";

export default function SourcesList() {
  const { t, lang } = useT();
  const [sources, setSources] = useState<SourceDto[] | null>(null);
  const [fresh, setFresh] = useState<{ type: SourceDto["type"]; secrets: SourceSecretsDto } | null>(null);

  const load = useCallback(async () => {
    const r = await api<{ sources: SourceDto[] }>("/sources");
    if (r.ok) setSources(r.data.sources);
  }, []);

  useEffect(() => {
    const id = setTimeout(load, 0);
    return () => clearTimeout(id);
  }, [load]);

  return (
    <div className="stack">
      {fresh && <SecretsPanel type={fresh.type} secrets={fresh.secrets} onDone={() => setFresh(null)} />}

      <section className="card">
        <div className="row-between" style={{ marginBottom: 4 }}>
          <h2 style={{ margin: 0 }}>{t("sources")}</h2>
          <Link href="/sources/new" className="btn btn-sm btn-primary" style={{ textDecoration: "none", display: "inline-grid", placeItems: "center" }}>
            + {t("addSource")}
          </Link>
        </div>

        {sources && sources.length === 0 && <p className="muted">{t("noSources")}</p>}

        {sources?.map((s) => (
          <div key={s.id} className="item">
            <div className="row-between">
              <div>
                <div className="item-title">{s.name}</div>
                <div className="muted">
                  <span className="chip">{t(`type_${s.type}` as Key)}</span> · {t("lastSeen")}{" "}
                  {s.lastSeenAt ? timeAgo(s.lastSeenAt, lang) : t("never")}
                </div>
              </div>
              {s.disabled && <span className="chip status-warn">⏸</span>}
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <button
                className="btn btn-sm"
                onClick={async () => {
                  await api(`/sources/${s.id}`, { method: "PATCH", body: { disabled: !s.disabled } });
                  load();
                }}
              >
                {s.disabled ? t("enable") : t("disable")}
              </button>
              {s.type !== "url-monitor" && (
                <button
                  className="btn btn-sm"
                  onClick={async () => {
                    const r = await api<{ secrets: SourceSecretsDto }>(`/sources/${s.id}/rotate`, { body: {} });
                    if (r.ok) setFresh({ type: s.type, secrets: r.data.secrets });
                  }}
                >
                  {t("rotate")}
                </button>
              )}
              <button
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  if (!confirm(t("confirmDelete"))) return;
                  await api(`/sources/${s.id}`, { method: "DELETE" });
                  load();
                }}
              >
                {t("delete")}
              </button>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
