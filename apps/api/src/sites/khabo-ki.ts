import { createServerClient } from "@supabase/ssr";
import type { SiteCredentials } from "@notify-hub/shared";
import { SiteLoginError, type SiteAdapter, type SiteCheck, type SiteSession } from "./types";

/**
 * Khabo Ki? (lunch ordering). Login = Supabase password auth with email `<phone digits>@khaboki.local`,
 * exactly what the website's login form does. Then the server-rendered /employee page is read as the
 * user sees it. Only fixed Khabo Ki? hosts are contacted (no user-supplied URLs => no SSRF surface).
 */
const SITE = "https://khabo-ki.vercel.app";
const PAGE = `${SITE}/employee`;

const NO_MENU = [/no menu published yet/i, /মেনু.{0,20}(এখনো|এখনও).{0,20}(প্রকাশ|দেওয়া)/];
const HEADING = /today['’]s lunch|আজকের (দুপুরের )?খাবার/i;
const DATE = /\b\d{1,2}\s+[A-Z][a-z]{2}\s+\d{4}\b/;

export function visibleText(html: string): string {
  return html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|section|article|button)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/**
 * Once ordering is over the page says so. Matches "closes 11:30" NOT (that is still open).
 * Wording is a best guess until a real closed page has been seen: reminders are also capped (maxReminders).
 */
const CLOSED = [/order(?:ing|s)?\s+(?:is\s+|are\s+|has\s+)?(?:now\s+)?closed/i, /closed\s+for\s+order/i, /locked\s*in/i, /অর্ডার.{0,20}বন্ধ/];

export type LunchPage =
  | { state: "login" }
  | { state: "unknown"; reason: string }
  | { state: "none" }
  | { state: "menu"; summary: string; closed: boolean };

export function readLunchPage(html: string, finalUrl = ""): LunchPage {
  if (/\/login(\?|$)/.test(finalUrl)) return { state: "login" };
  const text = visibleText(html);
  const at = text.search(HEADING);
  if (at < 0) return /password|পাসওয়ার্ড/i.test(text) ? { state: "login" } : { state: "unknown", reason: "no \"Today's lunch\" heading" };
  const section = text.slice(at);
  if (NO_MENU.some((re) => re.test(section))) return { state: "none" };
  const afterHeading = section.replace(HEADING, "");
  const d = afterHeading.match(DATE);
  const card = (d ? afterHeading.slice((d.index ?? 0) + d[0].length) : afterHeading)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" · ");
  return { state: "menu", summary: card.slice(0, 300) || "The menu is up.", closed: CLOSED.some((re) => re.test(section)) };
}

/** Khabo Ki?'s day is Dhaka's day. */
export function dhakaDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function khaboKiAdapter(opts: { supabaseUrl: string; anonKey: string; http?: typeof fetch }): SiteAdapter {
  const http = opts.http ?? fetch;

  async function login(creds: SiteCredentials): Promise<SiteSession> {
    const jar: SiteSession = new Map();
    const supabase = createServerClient(opts.supabaseUrl, opts.anonKey, {
      cookies: {
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        setAll: (list) => {
          for (const { name, value, options } of list) {
            if (!value || options?.maxAge === 0) jar.delete(name);
            else jar.set(name, value);
          }
        },
      },
      global: { fetch: http },
    });
    const phone = creds.username.replace(/\D/g, "");
    if (phone.length < 6 || phone.length > 15) throw new SiteLoginError("invalid phone number");
    const { error } = await supabase.auth.signInWithPassword({ email: `${phone}@khaboki.local`, password: creds.password });
    if (error) {
      // 400 invalid_credentials => wrong login. Anything else (429, 5xx, network) is not the user's fault.
      if (error.status === 400 || /invalid/i.test(error.message)) throw new SiteLoginError("wrong phone or password");
      throw new Error(`khabo-ki login unavailable (${error.status ?? "network"})`);
    }
    if (!jar.size) throw new Error("khabo-ki login returned no session");
    return jar;
  }

  async function check(session: SiteSession, now = new Date()): Promise<SiteCheck> {
    const res = await http(PAGE, {
      headers: { cookie: [...session].map(([n, v]) => `${n}=${v}`).join("; "), "user-agent": "MoneRekho/0.1", "accept-language": "en" },
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });
    // Next middleware may refresh the session: keep the new cookies.
    for (const line of res.headers.getSetCookie?.() ?? []) {
      const [pair] = line.split(";");
      const eq = pair!.indexOf("=");
      if (eq < 1) continue;
      const name = pair!.slice(0, eq).trim();
      const value = pair!.slice(eq + 1).trim();
      if (!value || /max-age=0/i.test(line)) session.delete(name);
      else session.set(name, value);
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location") ?? "/login";
      return /\/login/.test(loc) ? { state: "login" } : { state: "unknown", reason: `redirect to ${new URL(loc, SITE).pathname}` };
    }
    if (!res.ok) return { state: "unknown", reason: `HTTP ${res.status}` };

    const page = readLunchPage(await res.text(), res.url || PAGE);
    if (page.state === "login" || page.state === "unknown") return page;
    if (page.state === "none") return { state: "idle", status: "No menu yet today" };
    if (page.closed) return { state: "closed", status: "Ordering closed, no more notifications today" };
    const key = `khaboki:${dhakaDate(now)}:menu`;
    return {
      state: "open",
      status: "Menu is up",
      notification: { title: "Today's lunch is up 🍛", body: page.summary, url: PAGE, priority: "high", dedupeKey: key, alarm: true },
      reminder: (n) => ({
        title: "Reminder: lunch ordering is still open 🍛",
        body: `You haven't opened today's lunch yet. ${page.summary}`.slice(0, 500),
        url: PAGE,
        priority: "high",
        dedupeKey: `${key}:r${n}`,
        alarm: true,
      }),
    };
  }

  return { id: "khabo-ki", label: "Khabo Ki?", login, check };
}
