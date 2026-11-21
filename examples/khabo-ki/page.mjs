/**
 * Pure helpers for reading Khabo Ki?'s employee "Today's lunch" page. No network here (unit-tested).
 *
 * The page is server-rendered, so the plain HTML already holds what an employee sees:
 *   - no menu yet:  "Today's lunch · 21 Nov 2026 · No menu published yet. Check back once the kitchen list is in."
 *   - menu is up:   "Today's lunch · <date> · <the options / order card>"
 */

const NO_MENU = [/no menu published yet/i, /মেনু.{0,20}(এখনো|এখনও).{0,20}(প্রকাশ|দেওয়া)/];
const HEADING = /today['’]s lunch|আজকের (দুপুরের )?খাবার/i;
const DATE = /\b\d{1,2}\s+[A-Z][a-z]{2}\s+\d{4}\b/;

/** Visible text of an HTML document: drops scripts/styles/templates' markup, decodes basic entities. */
export function visibleText(html) {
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
 * @returns {{ state: "login" } | { state: "unknown", reason: string } | { state: "none" } | { state: "menu", summary: string }}
 */
export function readLunchPage(html, finalUrl = "") {
  if (/\/login(\?|$)/.test(finalUrl)) return { state: "login" };
  const text = visibleText(html);
  const at = text.search(HEADING);
  if (at < 0) {
    // Logged-out shell, an error page, or a redesign: never guess "menu is up" from it.
    return /password|পাসওয়ার্ড/i.test(text) ? { state: "login" } : { state: "unknown", reason: "no \"Today's lunch\" heading" };
  }
  const section = text.slice(at);
  if (NO_MENU.some((re) => re.test(section))) return { state: "none" };

  // Menu card = whatever follows the heading and its date line.
  const afterHeading = section.replace(HEADING, "");
  const d = afterHeading.match(DATE);
  const card = (d ? afterHeading.slice((d.index ?? 0) + d[0].length) : afterHeading)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" · ");
  return { state: "menu", summary: card.slice(0, 300) || "The menu is up." };
}

/** Today's date in Dhaka (Khabo Ki?'s day), YYYY-MM-DD. */
export function dhakaDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The notification sent to MoneRekho. dedupeKey = one per day, so polling every few minutes never repeats it. */
export function lunchNotification(summary, date) {
  return {
    title: "Today's lunch is up 🍛",
    body: `${summary}`.slice(0, 500),
    url: "https://khabo-ki.vercel.app/employee",
    priority: "high",
    dedupeKey: `khaboki:${date}:menu`,
  };
}
