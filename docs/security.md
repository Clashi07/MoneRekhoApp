# Security model

## What is protected, and how

| Asset | Protection |
|---|---|
| Passwords | scrypt (N=2^15), per-user salt, constant-time verify, dummy hash for unknown emails (no timing/account enumeration on login) |
| Session | 256-bit opaque token, only its SHA-256 stored; `httpOnly` + `SameSite=Lax` (+`Secure` in production) cookie for web; cookie-authenticated writes also require `X-Requested-With` (CSRF) |
| Source bearer tokens / device sessions | stored hashed; shown once; rotate any time (old one dies immediately) |
| Source secrets (HMAC / provider signing secrets) | AES-256-GCM at rest, AAD = source id |
| Notification title/body | AES-256-GCM at rest, AAD = owner user id (ciphertext can't be moved between users) |
| Webhook authenticity | GitHub `X-Hub-Signature-256`, Slack `v0` signature + 5-min replay window, Telegram secret header, NotifyHub `X-NotifyHub-Signature: t=…,v1=…` (HMAC over `t.body`, 5-min window). All constant-time, computed over the **raw bytes** |
| Unauthenticated probing | every pre-auth failure on `/v1/ingest/:id` returns the same bare `401`; failed attempts are counted per IP (30/min) and then `429`; valid traffic is never counted |
| Abuse | per-source ingest limit (120/min), signup 10/h/IP, login 10/15 min per IP+email, body limits (64 KB, ingest 1 MB), caps on sources/devices/rules per user |
| SSRF | URL monitor resolves DNS **inside the connection** and rejects private/loopback/link-local/metadata/CGNAT addresses at connect time (no rebinding gap), re-validates every redirect hop, port 80/443 only, 1 MB / 10 s caps. Web-push endpoints must belong to known push services |
| Clickable URLs | only `https://` (and `http://localhost`) accepted; the SW and the apps re-check before opening |
| Multi-tenancy | every query is scoped by `user_id`; foreign ids return `404` (tested) |
| Logs | `authorization` / `cookie` redacted; no notification text, tokens or endpoints are logged |

## E2EE: what it is and isn't

- **Server-side encryption at rest** (above) protects a stolen database or backup. The server holds the key, so it is **not** end-to-end.
- **Sealed pushes** (`@notify-hub/crypto`): a phone generates an X25519 keypair, keeps the private key in the OS keystore and registers only the public key. The API seals each push to that key, so FCM/Google and the network see ciphertext; only the phone can open it. The API never has the private key. Scope of the guarantee: it protects the **push leg** (Google/Apple relays). The hub itself still sees plaintext when a webhook arrives and when it seals, and it stores the text (encrypted at rest with a server-held key) for the inbox.
- Web Push payloads are already end-to-end encrypted to the browser by the Web Push standard, so sealing adds nothing there.
- Inbox history fetched over HTTPS is server-decrypted (it must be, to render on the web).

## Known limitations (be honest with your users)

- Rate limiting is per-process unless `REDIS_URL` is set.
- No email verification / password reset flow yet; `ALLOW_SIGNUP=false` turns signup off for a private instance.
- Session token for native apps sits in the OS keystore; the Android forwarder keeps its **ingest token** in app-private SharedPreferences (sandboxed, file-based-encrypted by Android, but not Keystore-wrapped).
- Forwarding other apps' notifications is powerful: it is opt-in per app, defaults to none, and you should never tick banking/OTP apps.
- iOS push needs Firebase Messaging added to the Expo app (see mobile.md).
- Tests do not cover real Postgres/Redis (Docker was unavailable); the SQL is standard but run `pnpm test` against your Postgres before relying on it.
