-- Core schema. Notification text and source secrets are stored encrypted (see security/crypto.ts).

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  name          text,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower ON users (lower(email));

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE sources (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type           text NOT NULL,
  name           text NOT NULL,
  token_hash     text NOT NULL UNIQUE,      -- sha256 of the bearer token (token-auth sources)
  secret_enc     text NOT NULL,             -- AES-GCM encrypted HMAC / provider secret
  config         jsonb NOT NULL DEFAULT '{}',
  state          jsonb NOT NULL DEFAULT '{}', -- poller state (seen ids, last hash)
  disabled       boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz,
  last_polled_at timestamptz
);
CREATE INDEX sources_user ON sources (user_id);
CREATE INDEX sources_poll ON sources (type) WHERE type = 'url-monitor';

CREATE TABLE devices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform     text NOT NULL CHECK (platform IN ('android','ios','web')),
  name         text,
  push_token   text UNIQUE,                 -- FCM registration token (android/ios)
  wp_endpoint  text UNIQUE,                 -- Web Push subscription
  wp_p256dh    text,
  wp_auth      text,
  public_key   text,                        -- X25519 key for sealed (E2EE) payloads
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX devices_user ON devices (user_id);

CREATE TABLE notifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id       uuid NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  title_enc       text NOT NULL,
  body_enc        text NOT NULL,
  url             text,
  priority        text NOT NULL DEFAULT 'normal',
  dedupe_key      text,
  suppressed      boolean NOT NULL DEFAULT false,
  suppress_reason text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  read_at         timestamptz,
  deleted_at      timestamptz
);
-- A source can never produce the same dedupe key twice (also covers soft-deleted rows).
CREATE UNIQUE INDEX notifications_dedupe ON notifications (source_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX notifications_inbox ON notifications (user_id, created_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE rules (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data       jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rules_user ON rules (user_id);

CREATE TABLE deliveries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  device_id       uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  status          text NOT NULL CHECK (status IN ('sent','failed')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (notification_id, device_id)
);
