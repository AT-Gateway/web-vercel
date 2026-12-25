-- Remote controls, pinned chats, texts to send later, and replies to missed calls.

ALTER TABLE gateway_devices
  -- Someone has the Controls screen open until then; the phone checks in faster.
  ADD COLUMN IF NOT EXISTS live_until TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS pinned_chats (
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL,
  pinned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (pairing_id, thread_id)
);

-- Waiting texts. One moves to messages/outbox (same id) when its time comes.
CREATE TABLE IF NOT EXISTS scheduled_messages (
  id UUID PRIMARY KEY,
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  gateway_device_id TEXT NOT NULL REFERENCES gateway_devices(id) ON DELETE CASCADE,
  peer TEXT NOT NULL,
  body TEXT NOT NULL,
  sim_slot_index INTEGER NOT NULL DEFAULT 0,
  send_at_ms BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_messages_due
  ON scheduled_messages (gateway_device_id, send_at_ms);

CREATE TABLE IF NOT EXISTS auto_reply_settings (
  pairing_id UUID PRIMARY KEY REFERENCES pairings(id) ON DELETE CASCADE,
  settings JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Last automatic reply per number, so repeated calls get one text.
CREATE TABLE IF NOT EXISTS auto_replies (
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL,
  replied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (pairing_id, thread_id)
);
