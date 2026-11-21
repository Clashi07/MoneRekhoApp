"use client";
import { useState } from "react";
import { howTo, type SourceSecretsDto, type SourceType } from "@notify-hub/shared";
import { useT } from "@/lib/i18n";

export default function SecretsPanel({ type, secrets, onDone }: { type: SourceType; secrets: SourceSecretsDto; onDone: () => void }) {
  const { t } = useT();
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard blocked: user can still select the text */
    }
  };

  const rows: [string, string | null][] = [
    ["ingestUrl", secrets.ingestUrl],
    ["token", secrets.token],
    ["secret", secrets.secret],
  ];

  return (
    <section className="card stack" role="status">
      <h3>{t("secretsTitle")}</h3>
      <p className="muted status-warn">{t("secretsNote")}</p>
      {rows
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <div key={k} className="stack" style={{ gap: 4 }}>
            <div className="row-between">
              <span className="muted">{t(k as "ingestUrl" | "token" | "secret")}</span>
              <button className="btn btn-sm" onClick={() => copy(k, v!)}>
                {copied === k ? t("copied") : t("copy")}
              </button>
            </div>
            <div className="code">{v}</div>
          </div>
        ))}
      <div className="muted">{t("example")}</div>
      <div className="code">{howTo(type, secrets)}</div>
      <button className="btn btn-primary" onClick={onDone}>
        {t("done")}
      </button>
    </section>
  );
}
