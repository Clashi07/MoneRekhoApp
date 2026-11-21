#!/usr/bin/env node
/**
 * DUMMY Khabo Ki? -> MoneRekho integration.
 *
 * Khabo Ki?'s "Today's lunch" screen has these states; each maps to one notification:
 *   menu      the day's options are published       "Today's lunch is up"
 *   reminder  ordering is about to close            "Ordering closes in 30 min"
 *   locked    ordering closed, your pick is final   "Locked in: beef + khichuri"
 *   ready     lunch arrived                         "Lunch is here"
 *
 * Today this script plays Khabo Ki?'s part with dummy data. In production the SAME request is made by
 * Khabo Ki?'s backend (or a database webhook) when the menu is published / ordering closes: see README.md.
 * Nothing here touches Khabo Ki? itself.
 *
 *   NOTIFYHUB_INGEST_URL=http://localhost:4000/v1/ingest/<sourceId> NOTIFYHUB_TOKEN=nh_src_... \
 *     node send-lunch.mjs menu
 *   node send-lunch.mjs all                       # menu -> reminder -> locked, 4 s apart
 *   node send-lunch.mjs locked --picked "Chicken + khichuri" --date 2026-11-19
 */
const url = process.env.NOTIFYHUB_INGEST_URL;
const token = process.env.NOTIFYHUB_TOKEN;
if (!url || !token) {
  console.error("Set NOTIFYHUB_INGEST_URL and NOTIFYHUB_TOKEN (create a source in the MoneRekho app).");
  process.exit(2);
}

const [event = "menu", ...rest] = process.argv.slice(2);
const flag = (name, def) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 && rest[i + 1] ? rest[i + 1] : def;
};

// Dummy data mirrors the real screen: two options, "beef + khichuri" picked, 18 Nov 2026.
const date = flag("date", new Date().toISOString().slice(0, 10));
const options = flag("options", "beef + khichuri,Chicken + khichuri").split(",").map((s) => s.trim());
const picked = flag("picked", options[0]);
const minutes = Number(flag("minutes", "30"));
const LINK = "https://khabo-ki.vercel.app/"; // must be https; the hub also refuses non-https links

const events = {
  menu: () => ({
    title: "Today's lunch is up 🍛",
    body: `${options.join("  or  ")}. Pick yours before ordering closes.`,
    priority: "normal",
  }),
  reminder: () => ({
    title: `Ordering closes in ${minutes} min ⏰`,
    body: `You haven't picked yet. Options: ${options.join(" / ")}.`,
    priority: "high",
  }),
  locked: () => ({
    title: "Ordering closed",
    body: `Locked in: ${picked}`,
    priority: "normal",
  }),
  ready: () => ({
    title: "Lunch is here 🍱",
    body: `${picked}. Come and get it!`,
    priority: "high",
  }),
};

async function send(name) {
  const make = events[name];
  if (!make) {
    console.error(`Unknown event "${name}". Use: ${Object.keys(events).join(", ")}, all`);
    process.exit(2);
  }
  const res = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      ...make(),
      url: LINK,
      // One notification per day per event: re-running the script never duplicates it.
      dedupeKey: `khaboki:${date}:${name}`,
    }),
  });
  const body = await res.json().catch(() => ({}));
  console.log(`${name.padEnd(8)} -> HTTP ${res.status}`, res.ok ? `accepted=${body.accepted} duplicates=${body.duplicates}` : JSON.stringify(body));
}

if (event === "all") {
  for (const name of ["menu", "reminder", "locked"]) {
    await send(name);
    await new Promise((r) => setTimeout(r, 4000));
  }
} else {
  await send(event);
}
