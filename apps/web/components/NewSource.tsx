"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { SourceSecretsDto, SourceType } from "@notify-hub/shared";
import { api } from "@/lib/api";
import { useT, type Key } from "@/lib/i18n";
import SecretsPanel from "./SecretsPanel";

const TYPES: SourceType[] = ["generic", "github", "telegram", "slack", "gmail", "url-monitor"];

export default function NewSource() {
  const { t } = useT();
  const router = useRouter();
  const [type, setType] = useState<SourceType>("generic");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const [created, setCreated] = useState<{ type: SourceType; secrets: SourceSecretsDto } | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { type, name: f.get("name") };
    if (type === "slack" && f.get("secret")) body.secret = f.get("secret");
    if (type === "url-monitor") {
      body.config = { url: f.get("url"), kind: f.get("kind"), intervalMinutes: Number(f.get("interval")) };
    }
    const r = await api<{ secrets: SourceSecretsDto }>("/sources", { body });
    setBusy(false);
    if (r.ok) setCreated({ type, secrets: r.data.secrets });
    else setError("errorGeneric");
  }

  if (created) {
    return (
      <SecretsPanel
        type={created.type}
        secrets={created.secrets}
        onDone={() => router.push("/sources")}
      />
    );
  }

  return (
    <form className="card stack" onSubmit={submit}>
      <h2>{t("addSource")}</h2>

      <label className="field">
        {t("sourceType")}
        <select className="select" value={type} onChange={(e) => setType(e.target.value as SourceType)}>
          {TYPES.map((x) => (
            <option key={x} value={x}>
              {t(`type_${x}` as Key)}
            </option>
          ))}
        </select>
      </label>

      <label className="field">
        {t("sourceName")}
        <input className="input" name="name" required maxLength={60} placeholder="My CI server" />
      </label>

      {type === "slack" && (
        <label className="field">
          {t("secretOptional")}
          <input className="input" name="secret" type="password" minLength={8} maxLength={256} autoComplete="off" />
        </label>
      )}

      {type === "url-monitor" && (
        <>
          <label className="field">
            {t("monitorUrl")}
            <input className="input" name="url" type="url" required maxLength={500} placeholder="https://example.com/feed.xml" />
          </label>
          <label className="field">
            {t("monitorKind")}
            <select className="select" name="kind" defaultValue="rss">
              <option value="rss">{t("kindRss")}</option>
              <option value="page">{t("kindPage")}</option>
            </select>
          </label>
          <label className="field">
            {t("monitorEvery")}
            <input className="input" name="interval" type="number" min={5} max={1440} defaultValue={30} required />
          </label>
        </>
      )}

      {error && (
        <p className="status-bad" role="alert">
          {t(error)}
        </p>
      )}
      <button className="btn btn-primary" disabled={busy}>
        {busy ? t("working") : t("create")}
      </button>
      <Link href="/sources" className="muted">
        ← {t("navSources")}
      </Link>
    </form>
  );
}
