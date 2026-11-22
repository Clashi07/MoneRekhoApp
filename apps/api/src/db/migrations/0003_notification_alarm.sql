-- A notification can ask the phone to ring like an alarm (e.g. the Khabo Ki lunch menu is up).
ALTER TABLE notifications ADD COLUMN alarm boolean NOT NULL DEFAULT false;
