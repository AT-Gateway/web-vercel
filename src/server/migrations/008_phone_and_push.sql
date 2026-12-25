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
