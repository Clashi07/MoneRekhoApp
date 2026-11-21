# Deploy

## What runs where

| Piece | Needs | Good hosts |
|---|---|---|
| `apps/api` | long-running Node, Postgres, (Redis) | Fly.io, Railway, Render, a VPS, Docker |
| `apps/web` | Node or serverless | Vercel, same host as the API |
| Postgres | managed or container | Neon, Supabase, RDS, `docker compose` |
| Redis | recommended in production | Upstash, Redis Cloud, container |

The API is **not** a fit for Vercel serverless: it holds an in-process queue/pollers and long-lived connections. The web app is fine on Vercel; set `API_URL` to the API's public https URL (the `/api/*` rewrite proxies to it, so cookies stay first-party).

## Environment (see `.env.example`)

Required: `DATABASE_URL`, `DATA_ENCRYPTION_KEY` (32 random bytes, base64: **losing it makes stored notifications unreadable**; back it up), `WEB_ORIGIN`, `PUBLIC_API_URL`.
Push: `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` (generate once; regenerating invalidates every browser subscription), `FIREBASE_SERVICE_ACCOUNT_JSON`.
Production: `NODE_ENV=production` (Secure cookies), `REDIS_URL`, `TRUST_PROXY=true` behind a reverse proxy (otherwise every client looks like the proxy and per-IP limits break), `ALLOW_SIGNUP=false` for a private instance.

## Steps

```bash
pnpm install --frozen-lockfile
pnpm --filter @notify-hub/api migrate        # also runs automatically on boot
pnpm --filter @notify-hub/api start          # API
pnpm --filter @notify-hub/web build && pnpm --filter @notify-hub/web start
```

Scale-out: run N API replicas **with Redis** (shared queue + rate limits), set `RUN_WORKERS=false` on them, and run one or more `pnpm --filter @notify-hub/api worker` processes for pollers/delivery. Pollers claim sources with `FOR UPDATE SKIP LOCKED`, so multiple workers never double-poll.

## Checklist

- HTTPS everywhere (service workers and push require it; `localhost` is exempt).
- `X-Forwarded-For` trusted only from your proxy.
- Postgres backups + `DATA_ENCRYPTION_KEY` backup stored separately.
- Run the suite once on real Postgres (the test DB's name must contain `test`; the helper truncates it): `TEST_DATABASE_URL=postgres://notify:notify_dev_only@localhost:5432/notifyhub_test pnpm --filter @notify-hub/api test`.
