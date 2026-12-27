export const MIGRATIONS: Array<{ id: string; sql: string }> = [
  { id: '001_init.sql', sql: `
-- SMS Gateway initial schema (PostgreSQL)

-- NOTE: We intentionally avoid using DB-generated UUIDs so the app can generate them.

CREATE TABLE IF NOT EXISTS gateway_devices (
  id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS pairings (
  id UUID PRIMARY KEY,
  gateway_device_id TEXT NOT NULL REFERENCES gateway_devices(id) ON DELETE CASCADE,
  gateway_pub_spki_b64 TEXT NOT NULL DEFAULT 'AA==',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pairings_gateway_created_at
  ON pairings (gateway_device_id, created_at DESC);

-- A "device" is any client that can hold a pair token.
-- Examples: PWA browser, Telegram bot, future native clients.
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS pair_tokens (
  token TEXT PRIMARY KEY,
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  device_type TEXT NOT NULL,
  device_label TEXT,
  pub_spki_b64 TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pair_tokens_pairing_created_at
  ON pair_tokens (pairing_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pair_tokens_device
  ON pair_tokens (device_id);

CREATE TABLE IF NOT EXISTS join_codes (
  code TEXT PRIMARY KEY,
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  gateway_device_id TEXT NOT NULL REFERENCES gateway_devices(id) ON DELETE CASCADE,
  gateway_pub_spki_b64 TEXT NOT NULL DEFAULT 'AA==',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  created_by_token TEXT
);

CREATE INDEX IF NOT EXISTS idx_join_codes_pairing
  ON join_codes (pairing_id);

-- Contacts are owned by a gateway device (Android phone), not by a pairing.
CREATE TABLE IF NOT EXISTS contacts (
  gateway_device_id TEXT NOT NULL REFERENCES gateway_devices(id) ON DELETE CASCADE,
  norm TEXT NOT NULL,
  tail TEXT NOT NULL,
  display_name TEXT NOT NULL,
  raw_number TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (gateway_device_id, norm)
);

CREATE INDEX IF NOT EXISTS idx_contacts_gateway_tail
  ON contacts (gateway_device_id, tail);

-- Conversation summary table.
CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY,
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  peer TEXT NOT NULL,
  peer_norm TEXT,
  peer_tail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_message_ts_ms BIGINT NOT NULL,
  last_message_preview TEXT NOT NULL,
  last_body_is_encrypted BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (pairing_id, peer)
);

CREATE INDEX IF NOT EXISTS idx_conversations_pairing_last_ts
  ON conversations (pairing_id, last_message_ts_ms DESC);

-- All messages (inbound + outbound)
CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY,
  pairing_id UUID REFERENCES pairings(id) ON DELETE SET NULL,
  gateway_device_id TEXT NOT NULL REFERENCES gateway_devices(id) ON DELETE CASCADE,
  peer TEXT NOT NULL,
  peer_norm TEXT,
  peer_tail TEXT,
  direction TEXT NOT NULL,
  body TEXT NOT NULL,
  body_is_encrypted BOOLEAN NOT NULL DEFAULT false,
  ts_ms BIGINT NOT NULL,
  status TEXT NOT NULL,
  delivered_at_ms BIGINT,
  created_by TEXT NOT NULL,
  sim_slot_index INTEGER,
  subscription_id INTEGER
);

CREATE INDEX IF NOT EXISTS idx_messages_pair_peer_ts
  ON messages (pairing_id, peer, ts_ms);

CREATE INDEX IF NOT EXISTS idx_messages_pair_ts
  ON messages (pairing_id, ts_ms DESC);

CREATE INDEX IF NOT EXISTS idx_messages_gateway_outbox
  ON messages (gateway_device_id, direction, status, ts_ms);

-- Outbox rows exist only for outbound messages that are queued/sending.
CREATE TABLE IF NOT EXISTS outbox (
  message_id UUID PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  claimed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_outbox_claimed_at
  ON outbox (claimed_at);

-- Append-only status/delivery history.
CREATE TABLE IF NOT EXISTS delivery_receipts (
  id BIGSERIAL PRIMARY KEY,
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  reported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  meta JSONB
);

CREATE INDEX IF NOT EXISTS idx_delivery_receipts_message
  ON delivery_receipts (message_id, reported_at DESC);

-- Web push subscriptions (per pairing + device)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  subscription JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (pairing_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_pairing
  ON push_subscriptions (pairing_id);

` },
  { id: '002_thread_indexes.sql', sql: `
-- Improve performance for thread-based queries.

CREATE INDEX IF NOT EXISTS idx_messages_pair_tail_ts
  ON messages (pairing_id, peer_tail, ts_ms);

CREATE INDEX IF NOT EXISTS idx_messages_pair_norm_ts
  ON messages (pairing_id, peer_norm, ts_ms);

CREATE INDEX IF NOT EXISTS idx_conversations_pair_tail_ts
  ON conversations (pairing_id, peer_tail, last_message_ts_ms DESC);

` },
  { id: '003_telegram_sessions.sql', sql: `
-- Telegram sessions: store per-chat context (selected gateway, default SIM, last opened conversation)

CREATE TABLE IF NOT EXISTS telegram_sessions (
  chat_id TEXT PRIMARY KEY,
  gateway_device_id TEXT,
  last_peer TEXT,
  last_thread_id TEXT,
  default_sim_slot_index INTEGER,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_telegram_sessions_updated_at
  ON telegram_sessions (updated_at DESC);

` },
  { id: '004_telegram_bot_links.sql', sql: `
-- Telegram bot linking, chat subscriptions, and per-pairing alert settings

CREATE TABLE IF NOT EXISTS telegram_pairing_settings (
  pairing_id UUID PRIMARY KEY REFERENCES pairings(id) ON DELETE CASCADE,
  alerts_enabled BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS telegram_link_codes (
  code TEXT PRIMARY KEY,
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_telegram_link_codes_pairing
  ON telegram_link_codes (pairing_id, expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_telegram_link_codes_expires_at
  ON telegram_link_codes (expires_at);

CREATE TABLE IF NOT EXISTS telegram_chat_subscriptions (
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL,
  chat_type TEXT,
  username TEXT,
  first_name TEXT,
  last_name TEXT,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (pairing_id, chat_id)
);

CREATE INDEX IF NOT EXISTS idx_telegram_chat_subscriptions_pairing_enabled
  ON telegram_chat_subscriptions (pairing_id, enabled);

CREATE INDEX IF NOT EXISTS idx_telegram_chat_subscriptions_chat
  ON telegram_chat_subscriptions (chat_id, updated_at DESC);

` },
  { id: '005_chat_management.sql', sql: `
-- Chat blocking, thread cleanup support, and web-managed contact names.

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'android';

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS name_locked BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_contacts_gateway_source
  ON contacts (gateway_device_id, source, updated_at DESC);

CREATE TABLE IF NOT EXISTS blocked_chats (
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL,
  peer TEXT NOT NULL,
  peer_norm TEXT,
  peer_tail TEXT,
  note TEXT,
  blocked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (pairing_id, thread_id)
);

CREATE INDEX IF NOT EXISTS idx_blocked_chats_pairing_blocked_at
  ON blocked_chats (pairing_id, blocked_at DESC);

CREATE INDEX IF NOT EXISTS idx_blocked_chats_pairing_norm
  ON blocked_chats (pairing_id, peer_norm);

CREATE INDEX IF NOT EXISTS idx_blocked_chats_pairing_tail
  ON blocked_chats (pairing_id, peer_tail);

` },
  { id: '006_message_read_state.sql', sql: `
-- Persistent read state for inbound messages.
--
-- Read state is tracked per message (not by timestamp) because message
-- timestamps come from the phone's clock, which can drift from the server's.

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS read_at_ms BIGINT;

-- Existing history counts as read, so upgrading doesn't flag every old message.
UPDATE messages
  SET read_at_ms = (EXTRACT(EPOCH FROM now()) * 1000)::BIGINT
  WHERE direction = 'in' AND read_at_ms IS NULL;

-- Unread counts only ever scan unread inbound rows, which this keeps tiny.
CREATE INDEX IF NOT EXISTS idx_messages_unread
  ON messages (pairing_id, peer_tail, peer_norm)
  WHERE direction = 'in' AND read_at_ms IS NULL;
` },
  { id: '007_gateway_last_poll.sql', sql: `
-- Gateway liveness: the last time the Android gateway polled its outbox.
--
-- last_seen_at is also bumped by web sends (insertMessage upserts the gateway),
-- so it can't tell whether the phone is actually online. last_poll_at is only
-- updated by GET /api/android/outbox (claimOutbox), on the server clock.

ALTER TABLE gateway_devices
  ADD COLUMN IF NOT EXISTS last_poll_at TIMESTAMPTZ;
` },
  { id: '008_phone_and_push.sql', sql: `
-- Phone status, calls, remote actions, muted chats, per-device push settings,
-- and a log of wrong pairing codes (rate limiting).

-- What the phone last reported about itself (battery, network, SIMs, ...).
ALTER TABLE gateway_devices
  ADD COLUMN IF NOT EXISTS status JSONB,
  ADD COLUMN IF NOT EXISTS status_at TIMESTAMPTZ,
  -- Lowest battery level already announced (20 or 10); NULL once charged again.
  ADD COLUMN IF NOT EXISTS battery_alerted INTEGER;

CREATE TABLE IF NOT EXISTS calls (
  id UUID PRIMARY KEY,
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  gateway_device_id TEXT NOT NULL REFERENCES gateway_devices(id) ON DELETE CASCADE,
  -- Empty for a hidden number.
  peer TEXT NOT NULL,
  peer_norm TEXT,
  peer_tail TEXT,
  -- ringing | answered | missed | declined | outgoing
  state TEXT NOT NULL,
  started_at_ms BIGINT NOT NULL,
  duration_s INTEGER,
  seen_at_ms BIGINT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_calls_pairing_started
  ON calls (pairing_id, started_at_ms DESC);

CREATE INDEX IF NOT EXISTS idx_calls_missed_unseen
  ON calls (pairing_id)
  WHERE state = 'missed' AND seen_at_ms IS NULL;

-- Actions a paired device asks the phone to do. Short-lived: one the phone doesn't
-- pick up in time is never run later.
CREATE TABLE IF NOT EXISTS gateway_commands (
  id UUID PRIMARY KEY,
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  gateway_device_id TEXT NOT NULL REFERENCES gateway_devices(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  args JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- queued | running | done | failed
  status TEXT NOT NULL DEFAULT 'queued',
  result TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_gateway_commands_queued
  ON gateway_commands (gateway_device_id, created_at)
  WHERE status = 'queued';

CREATE TABLE IF NOT EXISTS muted_chats (
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL,
  muted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (pairing_id, thread_id)
);

-- Kept apart from push_subscriptions, whose rows go away when a subscription expires.
CREATE TABLE IF NOT EXISTS push_prefs (
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  prefs JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (pairing_id, device_id)
);

ALTER TABLE push_subscriptions
  -- Site address the device uses, for the link inside a declarative push.
  ADD COLUMN IF NOT EXISTS origin TEXT,
  ADD COLUMN IF NOT EXISTS last_ok_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS last_error_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS pair_failures (
  ip TEXT NOT NULL,
  failed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pair_failures_at
  ON pair_failures (failed_at);
` },
  { id: '009_controls.sql', sql: `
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
` },
  { id: '010_call_sim.sql', sql: `
-- Which SIM (0 or 1) a call came in on or went out from; NULL when the phone didn't say.
ALTER TABLE calls ADD COLUMN IF NOT EXISTS sim_slot INTEGER;
` },
  { id: '011_notify_plan.sql', sql: `
-- How a pairing wants to be told: which ways, and whether at once or one after another.
CREATE TABLE IF NOT EXISTS notify_plans (
  pairing_id UUID PRIMARY KEY REFERENCES pairings(id) ON DELETE CASCADE,
  plan JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Notifications on their way, while it isn't sure yet that someone saw them.
CREATE TABLE IF NOT EXISTS notify_jobs (
  pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  token UUID,
  -- NULL: the app reported back before the text itself arrived here.
  parcel JSONB,
  ways JSONB NOT NULL DEFAULT '[]'::jsonb,
  step INTEGER NOT NULL DEFAULT 0,
  wait_s INTEGER NOT NULL DEFAULT 8,
  app_failed BOOLEAN NOT NULL DEFAULT FALSE,
  done BOOLEAN NOT NULL DEFAULT FALSE,
  due_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (pairing_id, key)
);

CREATE INDEX IF NOT EXISTS idx_notify_jobs_open ON notify_jobs (due_at) WHERE NOT done;
CREATE INDEX IF NOT EXISTS idx_notify_jobs_token ON notify_jobs (token);
` },
];
