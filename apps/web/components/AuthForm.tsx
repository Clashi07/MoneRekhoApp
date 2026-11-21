"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";
import { useT, type Key } from "@/lib/i18n";
import { TopBar } from "./AppShell";

export default function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const { t } = useT();
  const router = useRouter();
  const [error, setError] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const r = await api<{ error?: string }>(mode === "login" ? "/auth/login" : "/auth/signup", {
      body: { email: f.get("email"), password: f.get("password") },
    });
    setBusy(false);
    if (r.ok) return router.replace("/");
    setError(
      r.status === 429
        ? "tooMany"
        : r.status === 409
          ? "emailTaken"
          : r.status === 403
            ? "signupOff"
            : r.status === 401
              ? "badCreds"
              : r.status === 400
                ? "weakInput"
                : "errorGeneric",
    );
  }

  return (
    <main className="shell">
      <TopBar />
      <form className="card stack" onSubmit={submit}>
        <h2>{t(mode)}</h2>
        <label className="field">
          {t("email")}
          <input className="input" name="email" type="email" autoComplete="email" required maxLength={254} />
        </label>
        <label className="field">
          {t("password")}
          <input
            className="input"
            name="password"
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            required
            minLength={mode === "signup" ? 10 : 1}
            maxLength={128}
          />
        </label>
        {error && (
          <p className="status-bad" role="alert">
            {t(error)}
          </p>
        )}
        <button className="btn btn-primary" disabled={busy}>
          {busy ? t("working") : t(mode)}
        </button>
        <Link href={mode === "login" ? "/signup" : "/login"} className="muted">
          {t(mode === "login" ? "noAccount" : "haveAccount")}
        </Link>
      </form>
    </main>
  );
}
