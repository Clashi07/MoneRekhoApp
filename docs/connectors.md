# Connectors

Create a source in the web app or mobile app (**Sources → Add source**). The one-time screen shows the ingest URL, token and secret, plus a ready-to-paste snippet. Ingest URL shape: `POST {PUBLIC_API_URL}/v1/ingest/{sourceId}`.

| Type | Auth | What you set up |
|---|---|---|
| `generic` | `Authorization: Bearer <token>` **or** `X-NotifyHub-Signature` | any script / service |
| `github` | `X-Hub-Signature-256` with the source secret | repo/org webhook |
| `telegram` | `X-Telegram-Bot-Api-Secret-Token` = source secret | `setWebhook` on your bot |
| `slack` | Slack signing secret (paste it when creating the source) | Slack app → Event Subscriptions |
| `gmail` | bearer token | Google Apps Script (below) |
| `url-monitor` | none (server polls) | URL + RSS/page + interval |

## Generic

```bash
curl -X POST "$INGEST_URL" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"title":"Backup finished","body":"42 GB in 6m","url":"https://example.com/b/9","priority":"normal","dedupeKey":"backup-2026-11-18"}'
```

Fields: `title` (1–120, required), `body` (≤500), `url` (https only), `priority` (`low|normal|high`), `dedupeKey` (≤128; resending the same key is a no-op). Unknown fields are rejected.

Don't want the token on the wire? Sign instead: header `X-NotifyHub-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`, valid for 5 minutes.

## GitHub

Repo → Settings → Webhooks → Add: Payload URL = ingest URL, content type `application/json`, secret = the source secret. Mapped events: push, pull_request (opened/reopened/closed/merged/ready/review requested), pull_request_review, issues, issue_comment, workflow_run (failures are `high` priority), release. Others (star, fork…) are ignored. `ping` is answered.

## Telegram

```bash
curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" -d url=$INGEST_URL -d secret_token=$SECRET
```
Messages and channel posts become notifications (title = chat, body = sender + text).

## Slack

Create a Slack app → Event Subscriptions → Request URL = ingest URL (the challenge is answered only after the signature verifies). Subscribe to `message.channels` and `app_mention`. Bot messages, edits and joins are ignored.

## Gmail (Apps Script forwarder)

No OAuth app or Pub/Sub; the script runs in *your* Google account and only holds this source's token.

```js
// script.google.com → new project → add a time-driven trigger (every 5 min) for check()
const URL = "PASTE_INGEST_URL", TOKEN = "PASTE_TOKEN";
function check() {
  const label = GmailApp.getUserLabelByName("notified") || GmailApp.createLabel("notified");
  GmailApp.search("is:unread in:inbox -label:notified newer_than:1d", 0, 20).forEach((t) => {
    const m = t.getMessages().pop();
    UrlFetchApp.fetch(URL, {
      method: "post", contentType: "application/json", headers: { Authorization: "Bearer " + TOKEN },
      payload: JSON.stringify({
        from: m.getFrom(), subject: m.getSubject(), snippet: m.getPlainBody().slice(0, 200),
        messageId: m.getId(), link: "https://mail.google.com/mail/u/0/#inbox/" + t.getId(),
      }),
    });
    t.addLabel(label);
  });
}
```

## URL monitor

`kind: rss` → notify on new feed items (RSS 2.0 / Atom; first poll just records a baseline). `kind: page` → notify when the visible text changes (scripts/styles/markup churn ignored). Minimum interval 5 min. Private/internal addresses are refused.

## Android notification forwarder

Not a webhook: the native module posts to a generic source named "This phone (forwarded)". See [mobile.md](mobile.md).
