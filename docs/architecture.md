# Architecture

## Flow

```
GitHub / Telegram / Slack / Gmail forwarder / your scripts        (webhooks)
URL monitor (RSS + page change)   <- server-side poller           (pull)
Android apps on your phone        <- NotificationListenerService  (local forward)
            │
            ▼  POST /v1/ingest/:sourceId
   ┌──────────────────────────── apps/api ────────────────────────────┐
   │ authenticate (bearer / signature) → rate limit → connector       │
   │ normalize → rules (mute/keywords/quiet hours) → encrypt → store  │
   │ (dedupe by source+key) → enqueue                                  │
   └───────────────┬──────────────────────────────────────────────────┘
                   ▼ queue (BullMQ on Redis, or in-memory fallback), retries + backoff
        delivery: for each device of the owner
           web   → Web Push (VAPID)                 → service worker shows it
           phone → FCM HTTP v1                       → OS shows it (plain) or app decrypts (sealed/E2EE)
        dead tokens (404/410/UNREGISTERED) are deleted automatically
```

Everything is stored in the inbox even when a rule suppresses the push; rules only gate delivery.

## Data model (`apps/api/src/db/migrations/0001_init.sql`)

`users` · `sessions` (hashed token, 30 d) · `sources` (hashed bearer token, encrypted secret, config/state JSON) · `devices` (FCM token **or** web-push subscription, optional E2EE public key) · `notifications` (encrypted title/body, unique `(source_id, dedupe_key)`) · `rules` · `deliveries` (per-device status; makes retries idempotent)

## Packages

- `@notify-hub/shared`: the contract. Every request body is a zod schema here; `NotificationDto`, `SourceDto`, `Rule`…
- `@notify-hub/crypto`: `generateKeyPair`, `seal`/`open` (X25519 sealed box), `wrapPrivateKey` (argon2id + secretbox backup).

## Design choices worth knowing

- **Recipient = source owner.** A source belongs to one user and notifies that user's devices. This is a personal/team inbox, not a broadcast hub. To notify *many* people from one app (e.g. "menu is up" to 200 employees), either give each person a source in that app's settings, or add shared sources/subscribers (a clean extension: a `source_subscribers` table and fan-out in `deliver.ts`).
- **Web uses cookies, mobile uses bearer tokens.** The web app talks to its own origin (`/api/*` is rewritten to the API), so the session cookie is first-party and `httpOnly`; native clients send `x-client: mobile` to get a token for the keystore.
- **Queue is pluggable.** `REDIS_URL` set → durable BullMQ + shared rate limits. Unset → in-memory (single process; jobs are lost on restart). Never run two API replicas without Redis.
- **Postgres or PGlite.** `DATABASE_URL=postgres://…` for production, `pglite://…` (Postgres compiled to WASM) for dev/tests without Docker. Same SQL.

## Adding a connector

1. `apps/api/src/connectors/<name>/index.ts` exporting a `Connector` (`auth`, optional `verify`/`handshake`, `normalize` → `NormalizedNotification[]`).
2. Register it in `connectors/index.ts`; add the name to `SourceType` in `packages/shared`.
3. Add its setup text to `howTo()` in shared, and unit tests next to the existing ones in `apps/api/test/unit.test.ts`.
