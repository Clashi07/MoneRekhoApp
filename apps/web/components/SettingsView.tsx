"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { RuleDto, SourceDto } from "@notify-hub/shared";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { usePush } from "@/lib/usePush";

function PushPanel() {
  const { t } = useT();
  const { state, busy, error, enable, disable } = usePush();
  return (
    <section className="card stack" aria-live="polite">
      <h2>{t("pushTitle")}</h2>
      {state === "loading" && <p className="muted">{t("working")}</p>}
      {state === "unsupported" && <p className="muted status-warn">{t("unsupported")}</p>}
      {state === "ios-install" && <p className="muted status-warn">{t("iosHint")}</p>}
      {state === "denied" && <p className="muted status-bad">{t("denied")}</p>}
      {state === "not-configured" && <p className="muted status-warn">{t("notConfigured")}</p>}
      {state === "off" && (
        <>
          <p className="muted">{t("pushOff")}</p>
          <button className="btn btn-primary" onClick={enable} disabled={busy}>
            {busy ? t("working") : t("enableBtn")}
          </button>
        </>
      )}
      {state === "on" && (
        <div className="row-between">
          <p className="muted status-ok" style={{ margin: 0 }}>
            ✓ {t("pushOn")}
          </p>
          <button className="btn btn-sm" onClick={disable} disabled={busy}>
            {t("disableBtn")}
          </button>
        </div>
      )}
      {error && <p className="muted status-bad">{t("errorGeneric")}</p>}
    </section>
  );
}

function describe(r: RuleDto["rule"], sources: SourceDto[], t: ReturnType<typeof useT>["t"]) {
  if (r.type === "mute-source") return `${t("ruleMute")}: ${sources.find((s) => s.id === r.sourceId)?.name ?? "?"}`;
  if (r.type === "keyword") return `${t("ruleKeyword")}: ${r.terms.join(", ")}`;
  return `${t("ruleQuiet")}: ${r.start}–${r.end}`;
}

function RulesPanel() {
  const { t } = useT();
  const [rules, setRules] = useState<RuleDto[]>([]);
  const [sources, setSources] = useState<SourceDto[]>([]);

  const load = useCallback(async () => {
    const [r, s] = await Promise.all([api<{ rules: RuleDto[] }>("/rules"), api<{ sources: SourceDto[] }>("/sources")]);
    if (r.ok) setRules(r.data.rules);
    if (s.ok) setSources(s.data.sources);
  }, []);

  useEffect(() => {
    const id = setTimeout(load, 0);
    return () => clearTimeout(id);
  }, [load]);

  const add = async (body: unknown) => {
    await api("/rules", { body });
    load();
  };

  return (
    <section className="card stack">
      <h2>{t("rules")}</h2>

      {rules.length === 0 && <p className="muted">{t("noRules")}</p>}
      {rules.map((r) => (
        <div key={r.id} className="row-between">
          <span>{describe(r.rule, sources, t)}</span>
          <button
            className="btn btn-sm"
            onClick={async () => {
              await api(`/rules/${r.id}`, { method: "DELETE" });
              load();
            }}
          >
            {t("remove")}
          </button>
        </div>
      ))}

      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          add({
            type: "quiet-hours",
            start: f.get("start"),
            end: f.get("end"),
            tzOffsetMinutes: -new Date().getTimezoneOffset(), // minutes east of UTC
            allowHighPriority: true,
          });
        }}
      >
        <strong>{t("quietHours")}</strong>
        <p className="muted">{t("quietHint")}</p>
        <div className="row">
          <label className="field" style={{ flex: 1 }}>
            {t("from")}
            <input className="input" type="time" name="start" defaultValue="22:00" required />
          </label>
          <label className="field" style={{ flex: 1 }}>
            {t("to")}
            <input className="input" type="time" name="end" defaultValue="07:00" required />
          </label>
        </div>
        <button className="btn">{t("save")}</button>
      </form>

      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const terms = String(new FormData(form).get("terms") ?? "")
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean)
            .slice(0, 20);
          if (terms.length) add({ type: "keyword", mode: "exclude", terms });
          form.reset();
        }}
      >
        <strong>{t("keywordMute")}</strong>
        <p className="muted">{t("keywordHint")}</p>
        <div className="row">
          <input className="input" name="terms" placeholder="promo, sale" style={{ flex: 1 }} maxLength={400} />
          <button className="btn">{t("add")}</button>
        </div>
      </form>

      {sources.length > 0 && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            add({ type: "mute-source", sourceId: new FormData(e.currentTarget).get("sourceId") });
          }}
        >
          <strong>{t("muteSource")}</strong>
          <div className="row">
            <select className="select" name="sourceId" style={{ flex: 1 }}>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button className="btn">{t("add")}</button>
          </div>
        </form>
      )}
    </section>
  );
}

type Device = { id: string; platform: string; name: string | null; e2ee: boolean };

function DevicesPanel() {
  const { t } = useT();
  const [devices, setDevices] = useState<Device[]>([]);
  const load = useCallback(async () => {
    const r = await api<{ devices: Device[] }>("/devices");
    if (r.ok) setDevices(r.data.devices);
  }, []);
  useEffect(() => {
    const id = setTimeout(load, 300);
    return () => clearTimeout(id);
  }, [load]);

  if (devices.length === 0) return null;
  return (
    <section className="card stack">
      <h2>{t("devices")}</h2>
      {devices.map((d) => (
        <div key={d.id} className="row-between">
          <span>
            <span className="chip">{d.platform}</span> {d.e2ee && <span className="chip">E2EE</span>} {d.name ?? ""}
          </span>
          <button
            className="btn btn-sm"
            onClick={async () => {
              await api(`/devices/${d.id}`, { method: "DELETE" });
              load();
            }}
          >
            {t("remove")}
          </button>
        </div>
      ))}
    </section>
  );
}

export default function SettingsView() {
  const { t } = useT();
  const router = useRouter();
  return (
    <>
      <PushPanel />
      <RulesPanel />
      <DevicesPanel />
      <button
        className="btn"
        onClick={async () => {
          await api("/auth/logout", { body: {} });
          router.replace("/login");
        }}
      >
        {t("logout")}
      </button>
    </>
  );
}
