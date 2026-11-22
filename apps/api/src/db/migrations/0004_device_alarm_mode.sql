-- How a phone wants alarm notifications (e.g. the Khabo Ki lunch menu):
--   notification = loud notification on the "alarm" channel (what every app build can do; the default)
--   screen       = data-only push; the app shows a full-screen alarm over the lock screen (needs the newer app)
--   off          = the user turned the alarm off in Settings: alarms arrive as ordinary notifications
ALTER TABLE devices ADD COLUMN alarm_mode text NOT NULL DEFAULT 'notification'
  CHECK (alarm_mode IN ('off', 'notification', 'screen'));
