-- Delivery log for non-device channels (Discord webhook, email). One row per (notification, channel)
-- so a retry after a partial failure never re-sends to a channel that already succeeded.

CREATE TABLE channel_deliveries (
  notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  channel         text NOT NULL,
  status          text NOT NULL CHECK (status IN ('sent','failed')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, channel)
);
