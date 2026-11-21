# Khabo Ki? → MoneRekho

## Real watcher (`watch.mjs`)

Logs in with your Khabo Ki? phone + password (same Supabase login as the website form), reads the employee "Today's lunch" page, and when the menu appears sends **"Today's lunch is up"** once per Dhaka day.

```bash
cp .env.example .env          # fill KHABOKI_PHONE, KHABOKI_PASSWORD, NOTIFYHUB_INGEST_URL, NOTIFYHUB_TOKEN
pnpm watch -- --dry-run       # log in + print what the page says, send nothing
pnpm watch -- --every 5       # poll every 5 min
pnpm test                     # page-parser tests
```

Menu text comes from the page's visible text after "Today's lunch" + date. The "no menu" state is matched on the real wording; the menu-card wording is a best effort until a real published menu has been seen.

## Dummy events (`send-lunch.mjs`)

`send-lunch.mjs` plays Khabo Ki?'s part: it POSTs the lunch events to a MoneRekho source. It uses **dummy data** copied from the real "Today's lunch" screen (beef + khichuri / Chicken + khichuri, ordering closed). It never contacts Khabo Ki?.

```bash
# 1. In the MoneRekho app: Sources → Add source → Script / webhook → name it "Khabo Ki?" → copy URL + token
export NOTIFYHUB_INGEST_URL=http://localhost:4000/v1/ingest/<sourceId>
export NOTIFYHUB_TOKEN=nh_src_...

node send-lunch.mjs menu        # "Today's lunch is up"
node send-lunch.mjs reminder    # "Ordering closes in 30 min"
node send-lunch.mjs locked      # "Locked in: beef + khichuri"
node send-lunch.mjs all         # the whole day, 4 s apart
```

Each event has a `dedupeKey` (`khaboki:<date>:<event>`), so re-running never creates duplicates.

## Wiring the real thing later

The request is the same; only *who sends it* changes. Pick one:

1. **Khabo Ki? backend (simplest, most reliable).** Where Khabo Ki? publishes the menu / closes ordering, add one `fetch(INGEST_URL, …)` like in `send()`. One source per person who wants it (their token in their profile), or add shared sources to the hub.
2. **Supabase database webhook.** Khabo Ki? runs on Supabase. A Database Webhook on the menu/orders table can call an endpoint when a row changes. Needs a small `supabase` connector in the hub that maps `{type, table, record}` to a notification, and the hub reachable from the internet.
3. **Pulling the page** (what the screenshot suggests) is possible only with an authorised session and a stable data source; avoid scraping HTML. Prefer 1 or 2.

Do not put Khabo Ki? credentials in this repo.
