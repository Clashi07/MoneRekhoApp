#!/usr/bin/env node
/**
 * REAL Khabo Ki? -> MoneRekho watcher.
 *
 * Logs in to Khabo Ki? as YOU (phone + password, exactly like the login form), reads the employee
 * "Today's lunch" page you see at https://khabo-ki.vercel.app/employee, and when the menu appears sends
 * "Today's lunch is up" to your MoneRekho source. One notification per day (dedupeKey), so it can poll often.
 *
 *   cp .env.example .env    # fill in KHABOKI_PHONE / KHABOKI_PASSWORD / NOTIFYHUB_*  (.env is gitignored)
 *   pnpm watch -- --dry-run         # log in, print what the page says, send nothing
 *   pnpm watch                      # check once
 *   pnpm watch -- --every 5         # keep checking every 5 minutes
 *
 * It only reads the page your account can already see. Credentials stay in your local .env and are only
 * ever sent to Khabo Ki?'s own login endpoint; nothing here logs them.
 */
import { createServerClient } from "@supabase/ssr";
import { dhakaDate, lunchNotification, readLunchPage } from "./page.mjs";

const SITE = "https://khabo-ki.vercel.app";
const env = (k) => {
  const v = process.env[k];
  if (!v) {
    console.error(`Missing ${k}. Copy .env.example to .env and fill it in.`);
    process.exit(2);
  }
  return v;
};

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const everyIdx = args.indexOf("--every");
const everyMin = everyIdx >= 0 ? Math.max(2, Number(args[everyIdx + 1]) || 5) : 0;

const phone = env("KHABOKI_PHONE").replace(/\D/g, "");
const password = env("KHABOKI_PASSWORD");
const supabaseUrl = env("KHABOKI_SUPABASE_URL");
const anonKey = env("KHABOKI_SUPABASE_ANON_KEY");
const ingestUrl = dryRun ? "" : env("NOTIFYHUB_INGEST_URL");
const ingestToken = dryRun ? "" : env("NOTIFYHUB_TOKEN");

/** Cookie jar shared by the Supabase client (login) and page fetches (Next middleware may refresh it). */
const jar = new Map();
const cookieHeader = () => [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
const absorbSetCookie = (res) => {
  for (const line of res.headers.getSetCookie?.() ?? []) {
    const [pair, ...attrs] = line.split(";");
    const eq = pair.indexOf("=");
    if (eq < 1) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    const expired = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a)) || value === "";
    if (expired) jar.delete(name);
    else jar.set(name, value);
  }
};

async function login() {
  jar.clear();
  const supabase = createServerClient(supabaseUrl, anonKey, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => {
        for (const { name, value, options } of list) {
          if (!value || options?.maxAge === 0) jar.delete(name);
          else jar.set(name, value);
        }
      },
    },
  });
  // Same mapping as Khabo Ki?'s login form: phone digits @khaboki.local.
  const { error } = await supabase.auth.signInWithPassword({ email: `${phone}@khaboki.local`, password });
  if (error) throw new Error(`Khabo Ki? login failed: ${error.message}`);
  if (!jar.size) throw new Error("Khabo Ki? login returned no session cookie");
}

async function fetchEmployeePage() {
  const res = await fetch(`${SITE}/employee`, {
    headers: { cookie: cookieHeader(), "user-agent": "MoneRekho-watcher/0.1", "accept-language": "en" },
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
  });
  absorbSetCookie(res);
  if (res.status >= 300 && res.status < 400) return { html: "", finalUrl: new URL(res.headers.get("location") ?? "/login", SITE).href };
  if (!res.ok) throw new Error(`Khabo Ki? /employee answered HTTP ${res.status}`);
  return { html: await res.text(), finalUrl: res.url || `${SITE}/employee` };
}

async function readPage() {
  if (!jar.size) await login();
  let page = await fetchEmployeePage();
  let r = readLunchPage(page.html, page.finalUrl);
  if (r.state === "login") {
    await login(); // session expired: log in again once
    page = await fetchEmployeePage();
    r = readLunchPage(page.html, page.finalUrl);
  }
  return r;
}

async function sendToHub(n) {
  const res = await fetch(ingestUrl, {
    method: "POST",
    headers: { authorization: `Bearer ${ingestToken}`, "content-type": "application/json" },
    body: JSON.stringify(n),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`MoneRekho ingest HTTP ${res.status} ${JSON.stringify(body)}`);
  return body;
}

let sentFor = "";
async function check() {
  const date = dhakaDate();
  const stamp = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Dhaka" });
  const r = await readPage();
  if (r.state === "none") return console.log(`[${stamp}] ${date}: no menu yet`);
  if (r.state !== "menu") return console.log(`[${stamp}] ${date}: could not read the page (${r.state}${r.reason ? `: ${r.reason}` : ""})`);
  if (dryRun) return console.log(`[${stamp}] ${date}: MENU IS UP -> would send:`, lunchNotification(r.summary, date));
  if (sentFor === date) return console.log(`[${stamp}] ${date}: menu up, already notified today`);
  const res = await sendToHub(lunchNotification(r.summary, date));
  sentFor = date;
  console.log(`[${stamp}] ${date}: MENU IS UP -> MoneRekho accepted=${res.accepted ?? "?"} duplicates=${res.duplicates ?? "?"}`);
}

async function main() {
  if (!everyMin) return check();
  console.log(`Watching Khabo Ki? every ${everyMin} min (Ctrl+C to stop)`);
  for (;;) {
    await check().catch((e) => console.error(`check failed: ${e.message}`));
    await new Promise((r) => setTimeout(r, everyMin * 60_000));
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
