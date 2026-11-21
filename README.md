# notify-hub (MoneRekho)

One inbox + push for every app, site and service you use. Anything that can make an HTTP request (a script, GitHub, Telegram, Slack, a website watcher, even other Android apps' notifications) sends to **sources**; you read them in the web app / PWA or on your phone, and get push even when nothing is open.

```
notify-hub/
├─ apps/
│  ├─ api/      Fastify + Postgres (+ Redis). Ingest, sources, devices, inbox, rules, auth, delivery, pollers
│  ├─ web/      Next.js dashboard + installable PWA (web push)
│  └─ mobile/   Expo app (Android push via FCM, optional E2EE, Android notification forwarder in Kotlin)
├─ packages/
│  ├─ shared/   zod schemas + types shared by every app
│  └─ crypto/   libsodium sealed-box E2EE helpers
├─ docs/        architecture, security, connectors, mobile, deploy
└─ docker-compose.yml   Postgres + Redis for local dev
```

## Quick start (no Docker needed)

```bash
pnpm install
cp .env.example apps/api/.env      # then edit: DATABASE_URL=pglite://./data/pglite and a DATA_ENCRYPTION_KEY
pnpm dev:api                       # http://localhost:4000   (migrates automatically)
pnpm dev:web                       # http://localhost:3000   (proxies /api/* to the API)
```

Generate the encryption key and (optionally) Web Push keys once:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # DATA_ENCRYPTION_KEY
npx web-push generate-vapid-keys                                              # VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY
```

Open http://localhost:3000, create an account, **Sources → Add source → Script / webhook**, and run the `curl` it shows you.

With Docker (real Postgres + Redis): `pnpm infra:up`, then use the `DATABASE_URL` / `REDIS_URL` from `.env.example`.

## Commands

| | |
|---|---|
| `pnpm test` | unit + end-to-end API tests (PGlite, in-memory queue, fake push senders) |
| `pnpm typecheck` | all packages |
| `pnpm dev:worker` | standalone queue consumer + pollers (needs Redis) |

## Docs

[architecture](docs/architecture.md) · [security](docs/security.md) · [connectors](docs/connectors.md) · [mobile](docs/mobile.md) · [deploy](docs/deploy.md)
