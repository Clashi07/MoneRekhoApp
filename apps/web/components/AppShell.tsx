"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { setLang, useT, type Key } from "@/lib/i18n";
import { useSession } from "@/lib/useSession";

const NAV: { href: string; label: Key; icon: string }[] = [
  { href: "/", label: "navInbox", icon: "🔔" },
  { href: "/sources", label: "navSources", icon: "🔌" },
  { href: "/settings", label: "navSettings", icon: "⚙️" },
];

export function TopBar() {
  const { t, lang } = useT();
  return (
    <header className="topbar">
      <Link href="/" className="brand" style={{ textDecoration: "none", color: "inherit" }}>
        <span className="brand-mark" aria-hidden>
          🔔
        </span>
        MoneRekho
      </Link>
      <button className="btn btn-sm" onClick={() => setLang(lang === "en" ? "bn" : "en")} aria-label="Language">
        {t("lang")}
      </button>
    </header>
  );
}

/** Authenticated frame: guards the page behind the session and renders the bottom tab bar. */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const session = useSession();
  const pathname = usePathname();
  const { t } = useT();

  return (
    <>
      <main className="shell shell-nav">
        <TopBar />
        {session.status === "authed" ? children : <p className="muted">…</p>}
      </main>
      <nav className="bottom-nav" aria-label="Main">
        <div className="bottom-nav-inner">
          {NAV.map((n) => {
            const active = n.href === "/" ? pathname === "/" : pathname.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href} className="nav-link" aria-current={active ? "page" : undefined}>
                <span className="nav-icon" aria-hidden>
                  {n.icon}
                </span>
                {t(n.label)}
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
