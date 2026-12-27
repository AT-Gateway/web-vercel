import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { PRIVATE_KINDS, type ControlCommand } from '../../lib/controls';
import type { Channel } from '../../lib/notifyPlan';
import { normalizePhone } from '../utils/phone';

export type CallState = 'ringing' | 'answered' | 'missed' | 'declined' | 'outgoing';

export type CallRow = {
  id: string;
  /** Same id as the SMS conversation with this number; '' for a hidden number. */
  threadId: string;
  peer: string;
  peerName: string | null;
  state: CallState;
  startedAt: number;
  durationS: number | null;
  seen: boolean;
  simSlotIndex: number | null;
};

export type CommandKind =
  | 'refresh'
  | 'ring'
  | 'stop_ring'
  | 'sync_contacts'
  | 'ussd'
  | 'decline_call'
  | ControlCommand['kind'];
export type CommandStatus = 'queued' | 'running' | 'done' | 'failed' | 'expired';

export type CommandRow = {
  id: string;
  kind: CommandKind;
  args: Record<string, unknown>;
  status: CommandStatus;
  result: string | null;
  createdAt: number;
};

/** The phone's own report; every field is optional because older phones send less. */
export type PhoneStatus = Record<string, unknown>;

export type PollInfo = {
  /** How long the phone had been silent before this poll (null = first poll ever). */
  previousIdleMs: number | null;
  /** Someone is using a paired app right now, or a call is ringing. */
  active: boolean;
  /** Someone has the Controls screen open. */
  live: boolean;
};

/** A text waiting for its time. */
export type ScheduledRow = {
  id: string;
  threadId: string;
  peer: string;
  peerName: string | null;
  body: string;
  simSlotIndex: 0 | 1;
  sendAt: number;
};

export type DueMessage = { id: string; pairingId: string; peer: string; body: string; simSlotIndex: 0 | 1; sendAt: number };

export type PushTarget = {
  deviceId: string;
  subscription: any;
  origin: string | null;
  prefs: unknown;
};

/** A command the phone hasn't picked up after this long is never run. */
const COMMAND_PICKUP_S = 90;
/** A command the phone picked up but never answered (USSD can take a while). */
const COMMAND_RUN_S = 120;
/** A call left "ringing" (the phone went offline mid-ring) stops counting as live. */
const RINGING_MAX_MS = 2 * 60_000;
/** How long one look at the Controls screen keeps the phone checking in fast. */
const LIVE_S = 15;
/** Answers with personal content (clipboard, notifications, location) are kept this long. */
const PRIVATE_RESULT_MIN = 5;

const commandStatusSql = `
  CASE
    WHEN status = 'queued' AND created_at < now() - interval '${COMMAND_PICKUP_S} seconds' THEN 'expired'
    WHEN status = 'running' AND claimed_at < now() - interval '${COMMAND_RUN_S} seconds' THEN 'expired'
    ELSE status
  END`;

function mapCommand(row: any): CommandRow {
  return {
    id: String(row.id),
    kind: row.kind,
    args: row.args ?? {},
    status: row.status,
    result: row.result ? String(row.result) : null,
    createdAt: Number(row.created_at_ms),
  };
}

/** A notification that tries one way after another. */
export type NotifyJob = {
  pairingId: string;
  key: string;
  token: string;
  /** See Parcel in services/deliver.ts. */
  parcel: unknown;
  ways: Channel[];
  step: number;
  appFailed: boolean;
  done: boolean;
};

/** Everything about the phone itself: status, calls, remote actions, push settings. */
export function createPhoneRepo(pool: Pool) {
  // ---------------- status ----------------

  async function savePhoneStatus(gatewayDeviceId: string, status: PhoneStatus) {
    await pool.query(
      `
      INSERT INTO gateway_devices(id, status, status_at) VALUES ($1, $2::jsonb, now())
      ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, status_at = now()
      `,
      [gatewayDeviceId, JSON.stringify(status)]
    );
    await forgetPrivateResults();
  }

  async function forgetPrivateResults() {
    await pool.query(
      `
      UPDATE gateway_commands SET result = NULL, args = '{}'::jsonb
      WHERE finished_at < now() - interval '${PRIVATE_RESULT_MIN} minutes'
        AND (result IS NOT NULL OR args <> '{}'::jsonb)
        AND (kind = ANY($1::text[]) OR kind IN ('set_clipboard', 'show_message', 'notification_reply', 'open_url', 'dial'))
      `,
      [PRIVATE_KINDS]
    );
  }

  /** The Controls screen is open: have the phone check in every second for a while. */
  async function keepLive(gatewayDeviceId: string) {
    await pool.query(`UPDATE gateway_devices SET live_until = now() + interval '${LIVE_S} seconds' WHERE id = $1`, [
      gatewayDeviceId,
    ]);
  }

  async function getPhoneStatus(
    gatewayDeviceId: string
  ): Promise<{ status: PhoneStatus | null; statusAgeMs: number | null; idleMs: number | null }> {
    const r = await pool.query(
      `
      SELECT status,
             (EXTRACT(EPOCH FROM (now() - status_at)) * 1000)::bigint AS status_age,
             (EXTRACT(EPOCH FROM (now() - last_poll_at)) * 1000)::bigint AS idle
      FROM gateway_devices WHERE id = $1
      `,
      [gatewayDeviceId]
    );
    const row = r.rows[0] as any;
    const ms = (v: any) => (v === null || v === undefined ? null : Math.max(0, Number(v)));
    return { status: row?.status ?? null, statusAgeMs: ms(row?.status_age), idleMs: ms(row?.idle) };
  }

  /**
   * Records that `level` (20 or 10) was announced. Returns false when that level, or a
   * lower one, already was, so each drop alerts once however many reports arrive.
   */
  async function claimBatteryAlert(gatewayDeviceId: string, level: number): Promise<boolean> {
    const r = await pool.query(
      `
      UPDATE gateway_devices SET battery_alerted = $2
      WHERE id = $1 AND (battery_alerted IS NULL OR battery_alerted > $2)
      `,
      [gatewayDeviceId, level]
    );
    return (r.rowCount ?? 0) > 0;
  }

  async function clearBatteryAlert(gatewayDeviceId: string) {
    await pool.query(
      'UPDATE gateway_devices SET battery_alerted = NULL WHERE id = $1 AND battery_alerted IS NOT NULL',
      [gatewayDeviceId]
    );
  }

  /** Marks the phone as polling now, and says how long it had been away. */
  async function touchGatewayPoll(gatewayDeviceId: string): Promise<PollInfo> {
    const r = await pool.query(
      `
      WITH before AS (
        SELECT id, last_poll_at FROM gateway_devices WHERE id = $1 FOR UPDATE
      ), touched AS (
        INSERT INTO gateway_devices(id, last_seen_at, last_poll_at) VALUES ($1, now(), now())
        ON CONFLICT (id) DO UPDATE SET last_seen_at = now(), last_poll_at = now()
        RETURNING id, live_until
      )
      SELECT
        (live_until IS NOT NULL AND live_until > now()) AS live,
        (SELECT (EXTRACT(EPOCH FROM (now() - last_poll_at)) * 1000)::bigint FROM before) AS idle,
        EXISTS (
          SELECT 1 FROM pair_tokens t JOIN pairings p ON p.id = t.pairing_id
          WHERE p.gateway_device_id = $1 AND t.last_seen_at > now() - interval '45 seconds'
        ) OR EXISTS (
          SELECT 1 FROM calls c
          WHERE c.gateway_device_id = $1 AND c.state = 'ringing' AND c.started_at_ms > $2
        ) AS active
      FROM touched
      `,
      [gatewayDeviceId, Date.now() - RINGING_MAX_MS]
    );
    const row = r.rows[0] as any;
    return {
      previousIdleMs: row?.idle === null || row?.idle === undefined ? null : Math.max(0, Number(row.idle)),
      active: row?.active === true,
      live: row?.live === true,
    };
  }

  // ---------------- calls ----------------

  /**
   * Adds a call or moves it forward. `changed` is false for a repeated report, and for
   * one that arrives out of order: a finished call never goes back to ringing.
   */
  async function upsertCall(input: {
    id: string;
    pairingId: string;
    gatewayDeviceId: string;
    peer: string;
    state: CallState;
    startedAt: number;
    durationS: number | null;
    simSlotIndex: number | null;
  }): Promise<{ changed: boolean; created: boolean }> {
    const { norm, tail } = normalizePhone(input.peer);
    const r = await pool.query(
      `
      INSERT INTO calls(id, pairing_id, gateway_device_id, peer, peer_norm, peer_tail, state, started_at_ms, duration_s, sim_slot)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT (id) DO UPDATE
        SET state = EXCLUDED.state,
            duration_s = COALESCE(EXCLUDED.duration_s, calls.duration_s),
            peer = CASE WHEN calls.peer = '' THEN EXCLUDED.peer ELSE calls.peer END,
            peer_norm = COALESCE(calls.peer_norm, EXCLUDED.peer_norm),
            peer_tail = COALESCE(calls.peer_tail, EXCLUDED.peer_tail),
            sim_slot = COALESCE(EXCLUDED.sim_slot, calls.sim_slot),
            updated_at = now()
        WHERE calls.gateway_device_id = EXCLUDED.gateway_device_id
          AND EXCLUDED.state <> 'ringing'
          AND (calls.state IN ('ringing', 'answered'))
          AND (calls.state, COALESCE(calls.duration_s, -1))
              IS DISTINCT FROM (EXCLUDED.state, COALESCE(EXCLUDED.duration_s, calls.duration_s, -1))
      RETURNING (xmax = 0) AS created
      `,
      [
        input.id,
        input.pairingId,
        input.gatewayDeviceId,
        input.peer,
        norm || null,
        tail || null,
        input.state,
        input.startedAt,
        input.durationS,
        input.simSlotIndex,
      ]
    );
    const row = r.rows[0] as any;
    return { changed: Boolean(row), created: row?.created === true };
  }

  async function listCalls(pairingId: string, limit: number, before?: number | null): Promise<CallRow[]> {
    const r = await pool.query(
      `
      SELECT c.id, c.peer, c.state, c.started_at_ms, c.duration_s, c.seen_at_ms, c.sim_slot,
             CASE WHEN c.peer = '' THEN '' ELSE COALESCE(c.peer_tail, c.peer_norm, c.peer) END AS thread_id,
             ct.display_name AS peer_name
      FROM calls c
      LEFT JOIN LATERAL (
        SELECT display_name FROM contacts
        WHERE gateway_device_id = c.gateway_device_id AND (norm = c.peer_norm OR tail = c.peer_tail)
        ORDER BY (norm = c.peer_norm) DESC, updated_at DESC
        LIMIT 1
      ) ct ON TRUE
      WHERE c.pairing_id = $1 AND ($3::bigint IS NULL OR c.started_at_ms < $3)
      ORDER BY c.started_at_ms DESC
      LIMIT $2
      `,
      [pairingId, limit, before ?? null]
    );
    const now = Date.now();
    return r.rows.map((row: any) => {
      const startedAt = Number(row.started_at_ms);
      return {
        id: String(row.id),
        threadId: String(row.thread_id),
        peer: String(row.peer),
        peerName: row.peer_name ? String(row.peer_name) : null,
        // The phone went offline mid-ring and never told us how it ended.
        state: row.state === 'ringing' && now - startedAt > RINGING_MAX_MS ? 'missed' : row.state,
        startedAt,
        durationS: row.duration_s === null ? null : Number(row.duration_s),
        seen: row.seen_at_ms !== null,
        simSlotIndex: row.sim_slot === null ? null : Number(row.sim_slot),
      };
    });
  }

  async function countMissedCalls(pairingId: string): Promise<number> {
    const r = await pool.query(
      `SELECT COUNT(*)::int AS n FROM calls WHERE pairing_id = $1 AND state = 'missed' AND seen_at_ms IS NULL`,
      [pairingId]
    );
    return Number((r.rows[0] as any)?.n ?? 0);
  }

  async function markCallsSeen(pairingId: string) {
    await pool.query(
      `UPDATE calls SET seen_at_ms = $2 WHERE pairing_id = $1 AND seen_at_ms IS NULL AND state <> 'ringing'`,
      [pairingId, Date.now()]
    );
  }

  // ---------------- direct connections ----------------

  /** Devices that still have access; the phone drops the direct links of all others. */
  async function listActiveDeviceIds(gatewayDeviceId: string): Promise<string[]> {
    const r = await pool.query(
      `
      SELECT DISTINCT t.device_id FROM pair_tokens t JOIN pairings p ON p.id = t.pairing_id
      WHERE p.gateway_device_id = $1
      `,
      [gatewayDeviceId]
    );
    return r.rows.map((row: any) => String(row.device_id));
  }

  // ---------------- remote actions ----------------

  async function createCommand(input: {
    pairingId: string;
    gatewayDeviceId: string;
    kind: CommandKind;
    args: Record<string, unknown>;
  }): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO gateway_commands(id, pairing_id, gateway_device_id, kind, args) VALUES ($1,$2,$3,$4,$5::jsonb)`,
      [id, input.pairingId, input.gatewayDeviceId, input.kind, JSON.stringify(input.args)]
    );
    // Results (USSD replies hold balances) aren't kept around.
    await pool.query(`DELETE FROM gateway_commands WHERE created_at < now() - interval '1 day'`);
    return id;
  }

  async function getCommand(pairingId: string, id: string): Promise<CommandRow | null> {
    const r = await pool.query(
      `
      SELECT id, kind, args, ${commandStatusSql} AS status, result,
             EXTRACT(EPOCH FROM created_at) * 1000 AS created_at_ms
      FROM gateway_commands WHERE pairing_id = $1 AND id = $2
      `,
      [pairingId, id]
    );
    return r.rows[0] ? mapCommand(r.rows[0]) : null;
  }

  /** Hands each fresh command to the phone exactly once. */
  async function claimCommands(gatewayDeviceId: string): Promise<CommandRow[]> {
    const r = await pool.query(
      `
      UPDATE gateway_commands SET status = 'running', claimed_at = now()
      WHERE id IN (
        SELECT id FROM gateway_commands
        WHERE gateway_device_id = $1 AND status = 'queued'
          AND created_at > now() - interval '${COMMAND_PICKUP_S} seconds'
        ORDER BY created_at ASC
        LIMIT 10
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, kind, args, status, result, EXTRACT(EPOCH FROM created_at) * 1000 AS created_at_ms
      `,
      [gatewayDeviceId]
    );
    return r.rows.map(mapCommand).sort((a: CommandRow, b: CommandRow) => a.createdAt - b.createdAt);
  }

  async function finishCommand(gatewayDeviceId: string, id: string, ok: boolean, result: string | null) {
    await pool.query(
      `
      UPDATE gateway_commands SET status = $3, result = $4, finished_at = now()
      WHERE gateway_device_id = $1 AND id = $2 AND status = 'running'
      `,
      [gatewayDeviceId, id, ok ? 'done' : 'failed', result]
    );
  }

  // ---------------- muted chats ----------------

  async function setThreadMuted(pairingId: string, threadId: string, muted: boolean) {
    if (muted) {
      await pool.query(
        'INSERT INTO muted_chats(pairing_id, thread_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [pairingId, threadId]
      );
    } else {
      await pool.query('DELETE FROM muted_chats WHERE pairing_id = $1 AND thread_id = $2', [pairingId, threadId]);
    }
  }

  async function listMutedThreads(pairingId: string): Promise<string[]> {
    const r = await pool.query('SELECT thread_id FROM muted_chats WHERE pairing_id = $1', [pairingId]);
    return r.rows.map((row: any) => String(row.thread_id));
  }

  async function isThreadMuted(pairingId: string, threadId: string): Promise<boolean> {
    const r = await pool.query('SELECT 1 FROM muted_chats WHERE pairing_id = $1 AND thread_id = $2', [
      pairingId,
      threadId,
    ]);
    return (r.rowCount ?? 0) > 0;
  }

  // ---------------- pinned chats ----------------

  async function setThreadPinned(pairingId: string, threadId: string, pinned: boolean) {
    if (pinned) {
      await pool.query('INSERT INTO pinned_chats(pairing_id, thread_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        pairingId,
        threadId,
      ]);
    } else {
      await pool.query('DELETE FROM pinned_chats WHERE pairing_id = $1 AND thread_id = $2', [pairingId, threadId]);
    }
  }

  async function listPinnedThreads(pairingId: string): Promise<string[]> {
    const r = await pool.query('SELECT thread_id FROM pinned_chats WHERE pairing_id = $1 ORDER BY pinned_at', [pairingId]);
    return r.rows.map((row: any) => String(row.thread_id));
  }

  // ---------------- texts to send later ----------------

  async function scheduleMessage(input: {
    id: string;
    pairingId: string;
    gatewayDeviceId: string;
    peer: string;
    body: string;
    simSlotIndex: 0 | 1;
    sendAt: number;
  }) {
    // The id comes from the client, so a retried request adds nothing.
    await pool.query(
      `
      INSERT INTO scheduled_messages(id, pairing_id, gateway_device_id, peer, body, sim_slot_index, send_at_ms)
      VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING
      `,
      [input.id, input.pairingId, input.gatewayDeviceId, input.peer, input.body, input.simSlotIndex, input.sendAt]
    );
  }

  async function listScheduled(pairingId: string): Promise<ScheduledRow[]> {
    const r = await pool.query(
      `
      SELECT s.id, s.peer, s.body, s.sim_slot_index, s.send_at_ms
      FROM scheduled_messages s WHERE s.pairing_id = $1 ORDER BY s.send_at_ms ASC LIMIT 200
      `,
      [pairingId]
    );
    return r.rows.map((row: any) => {
      const { norm, tail } = normalizePhone(String(row.peer));
      return {
        id: String(row.id),
        threadId: tail || norm || String(row.peer),
        peer: String(row.peer),
        peerName: null,
        body: String(row.body),
        simSlotIndex: Number(row.sim_slot_index) === 1 ? 1 : 0,
        sendAt: Number(row.send_at_ms),
      };
    });
  }

  /** False when it was already sent or removed. */
  async function cancelScheduled(pairingId: string, id: string): Promise<boolean> {
    const r = await pool.query('DELETE FROM scheduled_messages WHERE pairing_id = $1 AND id = $2', [pairingId, id]);
    return (r.rowCount ?? 0) > 0;
  }

  async function listDueMessages(gatewayDeviceId: string): Promise<DueMessage[]> {
    const r = await pool.query(
      `
      SELECT id, pairing_id, peer, body, sim_slot_index, send_at_ms FROM scheduled_messages
      WHERE gateway_device_id = $1 AND send_at_ms <= $2 ORDER BY send_at_ms ASC LIMIT 20
      `,
      [gatewayDeviceId, Date.now()]
    );
    return r.rows.map((row: any) => ({
      id: String(row.id),
      pairingId: String(row.pairing_id),
      peer: String(row.peer),
      body: String(row.body),
      simSlotIndex: Number(row.sim_slot_index) === 1 ? 1 : 0,
      sendAt: Number(row.send_at_ms),
    }));
  }

  // ---------------- replies to missed calls ----------------

  async function getAutoReply(pairingId: string): Promise<unknown> {
    const r = await pool.query('SELECT settings FROM auto_reply_settings WHERE pairing_id = $1', [pairingId]);
    return (r.rows[0] as any)?.settings ?? null;
  }

  async function setAutoReply(pairingId: string, settings: unknown) {
    await pool.query(
      `
      INSERT INTO auto_reply_settings(pairing_id, settings) VALUES ($1, $2::jsonb)
      ON CONFLICT (pairing_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = now()
      `,
      [pairingId, JSON.stringify(settings)]
    );
  }

  /** True once per number every six hours, however many calls are missed. */
  async function claimAutoReply(pairingId: string, threadId: string): Promise<boolean> {
    const r = await pool.query(
      `
      INSERT INTO auto_replies(pairing_id, thread_id) VALUES ($1, $2)
      ON CONFLICT (pairing_id, thread_id) DO UPDATE SET replied_at = now()
        WHERE auto_replies.replied_at < now() - interval '6 hours'
      `,
      [pairingId, threadId]
    );
    return (r.rowCount ?? 0) > 0;
  }

  // ---------------- push settings and health ----------------

  async function listPushTargets(pairingId: string): Promise<PushTarget[]> {
    const r = await pool.query(
      `
      SELECT s.device_id, s.subscription, s.origin, pp.prefs
      FROM push_subscriptions s
      LEFT JOIN push_prefs pp ON pp.pairing_id = s.pairing_id AND pp.device_id = s.device_id
      WHERE s.pairing_id = $1
      `,
      [pairingId]
    );
    return r.rows.map((row: any) => ({
      deviceId: String(row.device_id),
      subscription: row.subscription,
      origin: row.origin ? String(row.origin) : null,
      prefs: row.prefs ?? null,
    }));
  }

  async function setPushOrigin(pairingId: string, deviceId: string, origin: string | null) {
    await pool.query('UPDATE push_subscriptions SET origin = $3 WHERE pairing_id = $1 AND device_id = $2', [
      pairingId,
      deviceId,
      origin,
    ]);
  }

  async function getPushState(pairingId: string, deviceId: string) {
    const r = await pool.query(
      `
      SELECT
        (SELECT prefs FROM push_prefs WHERE pairing_id = $1 AND device_id = $2) AS prefs,
        s.device_id IS NOT NULL AS subscribed,
        EXTRACT(EPOCH FROM s.last_ok_at) * 1000 AS last_ok,
        s.last_error,
        EXTRACT(EPOCH FROM s.last_error_at) * 1000 AS last_error_at
      FROM (SELECT 1) one
      LEFT JOIN push_subscriptions s ON s.pairing_id = $1 AND s.device_id = $2
      `,
      [pairingId, deviceId]
    );
    const row = r.rows[0] as any;
    return {
      prefs: (row?.prefs ?? null) as unknown,
      subscribed: row?.subscribed === true,
      lastOkAt: row?.last_ok ? Number(row.last_ok) : null,
      lastError: row?.last_error ? String(row.last_error) : null,
      lastErrorAt: row?.last_error_at ? Number(row.last_error_at) : null,
    };
  }

  async function setPushPrefs(pairingId: string, deviceId: string, prefs: unknown) {
    await pool.query(
      `
      INSERT INTO push_prefs(pairing_id, device_id, prefs) VALUES ($1, $2, $3::jsonb)
      ON CONFLICT (pairing_id, device_id) DO UPDATE SET prefs = EXCLUDED.prefs, updated_at = now()
      `,
      [pairingId, deviceId, JSON.stringify(prefs)]
    );
  }

  /** `error` null = the push service accepted it. */
  async function recordPushResult(pairingId: string, deviceId: string, error: string | null) {
    await pool.query(
      error === null
        ? `UPDATE push_subscriptions SET last_ok_at = now(), last_error = NULL, last_error_at = NULL
           WHERE pairing_id = $1 AND device_id = $2`
        : `UPDATE push_subscriptions SET last_error = $3, last_error_at = now()
           WHERE pairing_id = $1 AND device_id = $2`,
      error === null ? [pairingId, deviceId] : [pairingId, deviceId, error.slice(0, 200)]
    );
  }

  /** Swaps a rotated subscription for its successor. The old endpoint is the credential. */
  async function rotatePushSubscription(oldEndpoint: string, subscription: any): Promise<boolean> {
    const r = await pool.query(
      `
      UPDATE push_subscriptions SET subscription = $2::jsonb, updated_at = now()
      WHERE subscription->>'endpoint' = $1
      `,
      [oldEndpoint, JSON.stringify(subscription)]
    );
    return (r.rowCount ?? 0) > 0;
  }

  // ---------------- one way after another ----------------

  async function getNotifyPlan(pairingId: string): Promise<unknown> {
    const r = await pool.query('SELECT plan FROM notify_plans WHERE pairing_id = $1', [pairingId]);
    return (r.rows[0] as any)?.plan ?? null;
  }

  async function setNotifyPlan(pairingId: string, plan: unknown) {
    await pool.query(
      `
      INSERT INTO notify_plans(pairing_id, plan) VALUES ($1, $2::jsonb)
      ON CONFLICT (pairing_id) DO UPDATE SET plan = EXCLUDED.plan, updated_at = now()
      `,
      [pairingId, JSON.stringify(plan)]
    );
  }

  const toJob = (row: any): NotifyJob => ({
    pairingId: String(row.pairing_id),
    key: String(row.key),
    token: String(row.token ?? ''),
    parcel: row.parcel ?? null,
    ways: Array.isArray(row.ways) ? row.ways : [],
    step: Number(row.step),
    appFailed: row.app_failed === true,
    done: row.done === true,
  });

  /** Remembers what is on its way. The app may have reported back before this. Null when it is known already. */
  async function openNotifyJob(j: {
    pairingId: string; key: string; token: string; parcel: unknown; ways: Channel[]; waitS: number;
  }): Promise<NotifyJob | null> {
    await pool.query(`DELETE FROM notify_jobs WHERE created_at < now() - interval '2 days'`);
    const r = await pool.query(
      `
      INSERT INTO notify_jobs(pairing_id, key, token, parcel, ways, wait_s, due_at)
      VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, now() + make_interval(secs => $6 + 2))
      ON CONFLICT (pairing_id, key) DO UPDATE SET
        token = EXCLUDED.token, ways = EXCLUDED.ways, wait_s = EXCLUDED.wait_s, due_at = EXCLUDED.due_at,
        -- Shown by the app: that only settles it when the app is one of the ways.
        done = notify_jobs.done AND EXCLUDED.ways ? 'app',
        parcel = CASE WHEN notify_jobs.done AND EXCLUDED.ways ? 'app' THEN '{}'::jsonb ELSE EXCLUDED.parcel END
      WHERE notify_jobs.parcel IS NULL
      RETURNING *
      `,
      [j.pairingId, j.key, j.token, JSON.stringify(j.parcel), JSON.stringify(j.ways), j.waitS]
    );
    return r.rows[0] ? toJob(r.rows[0]) : null;
  }

  /** Moves on to the next way. Null when someone else just did, or there is nothing left to do. */
  async function nextNotifyStep(pairingId: string, key: string, step: number): Promise<NotifyJob | null> {
    const r = await pool.query(
      `
      UPDATE notify_jobs SET step = step + 1, due_at = now() + make_interval(secs => wait_s + 30)
      WHERE pairing_id = $1 AND key = $2 AND step = $3 AND NOT done AND step + 1 < jsonb_array_length(ways)
      RETURNING *
      `,
      [pairingId, key, step]
    );
    return r.rows[0] ? toJob(r.rows[0]) : null;
  }

  /** It was sent; its confirmation has this long to arrive. */
  async function waitForNotifyJob(pairingId: string, key: string, step: number) {
    await pool.query(
      'UPDATE notify_jobs SET due_at = now() + make_interval(secs => wait_s) WHERE pairing_id = $1 AND key = $2 AND step = $3',
      [pairingId, key, step]
    );
  }

  async function finishNotifyJob(pairingId: string, key: string) {
    // What it said isn't needed anymore.
    await pool.query(
      `UPDATE notify_jobs SET done = TRUE, due_at = NULL, parcel = '{}'::jsonb WHERE pairing_id = $1 AND key = $2`,
      [pairingId, key]
    );
  }

  async function confirmNotifyReceipt(token: string) {
    await pool.query(`UPDATE notify_jobs SET done = TRUE, due_at = NULL, parcel = '{}'::jsonb WHERE token = $1`, [token]);
  }

  async function reportNotifyJob(pairingId: string, key: string, shown: boolean): Promise<NotifyJob | null> {
    const r = await pool.query(
      `
      INSERT INTO notify_jobs(pairing_id, key, app_failed, done) VALUES ($1, $2, NOT $3::boolean, $3::boolean)
      ON CONFLICT (pairing_id, key) DO UPDATE SET
        app_failed = NOT $3::boolean,
        done = notify_jobs.done OR $3::boolean,
        due_at = CASE WHEN $3::boolean THEN NULL ELSE notify_jobs.due_at END,
        parcel = CASE WHEN $3::boolean AND notify_jobs.parcel IS NOT NULL THEN '{}'::jsonb ELSE notify_jobs.parcel END
      RETURNING *
      `,
      [pairingId, key, shown]
    );
    return r.rows[0] ? toJob(r.rows[0]) : null;
  }

  /** Jobs whose time is up, already moved to their next way, and this phone's plan. */
  async function dueNotifyJobs(gatewayDeviceId: string): Promise<{ due: NotifyJob[]; plan: unknown; waiting: boolean }> {
    const due = await pool.query(
      `
      UPDATE notify_jobs SET step = step + 1, due_at = now() + make_interval(secs => wait_s + 30)
      WHERE NOT done AND due_at <= now() AND parcel IS NOT NULL AND step + 1 < jsonb_array_length(ways)
        AND pairing_id IN (SELECT id FROM pairings WHERE gateway_device_id = $1)
      RETURNING *
      `,
      [gatewayDeviceId]
    );
    const r = await pool.query(
      `
      SELECT p.id,
        (SELECT plan FROM notify_plans n WHERE n.pairing_id = p.id) AS plan,
        EXISTS (
          SELECT 1 FROM notify_jobs j
          WHERE j.pairing_id = p.id AND NOT j.done AND j.due_at IS NOT NULL AND j.created_at > now() - interval '5 minutes'
        ) AS waiting
      FROM pairings p WHERE p.gateway_device_id = $1 ORDER BY p.created_at DESC LIMIT 1
      `,
      [gatewayDeviceId]
    );
    const row = r.rows[0] as any;
    return { due: due.rows.map(toJob), plan: row?.plan ?? null, waiting: row?.waiting === true };
  }

  // ---------------- pairing code guesses ----------------

  /** Wrong codes in the last 10 minutes, from this address and from everyone. */
  async function countPairFailures(ip: string): Promise<{ fromIp: number; total: number }> {
    const r = await pool.query(
      `
      SELECT COUNT(*) FILTER (WHERE ip = $1)::int AS from_ip, COUNT(*)::int AS total
      FROM pair_failures WHERE failed_at > now() - interval '10 minutes'
      `,
      [ip]
    );
    const row = r.rows[0] as any;
    return { fromIp: Number(row?.from_ip ?? 0), total: Number(row?.total ?? 0) };
  }

  async function recordPairFailure(ip: string) {
    await pool.query('INSERT INTO pair_failures(ip) VALUES ($1)', [ip]);
    await pool.query(`DELETE FROM pair_failures WHERE failed_at < now() - interval '1 day'`);
  }

  // ---------------- catch-up ----------------

  /**
   * Whether this text is already stored. A text read back from the phone's inbox can
   * carry a slightly different time (and so a different id) than when it first arrived.
   */
  async function hasSimilarInbound(pairingId: string, peer: string, body: string, ts: number): Promise<boolean> {
    const { norm, tail } = normalizePhone(peer);
    const r = await pool.query(
      `
      SELECT 1 FROM messages
      WHERE pairing_id = $1 AND direction = 'in' AND body = $2
        AND COALESCE(peer_tail, peer_norm, peer) = $3
        AND ts_ms BETWEEN $4::bigint - 900000 AND $4::bigint + 900000
      LIMIT 1
      `,
      [pairingId, body, tail || norm || peer, ts]
    );
    return (r.rowCount ?? 0) > 0;
  }

  return {
    savePhoneStatus,
    getPhoneStatus,
    claimBatteryAlert,
    clearBatteryAlert,
    touchGatewayPoll,
    upsertCall,
    listCalls,
    countMissedCalls,
    markCallsSeen,
    listActiveDeviceIds,
    createCommand,
    getCommand,
    claimCommands,
    finishCommand,
    setThreadMuted,
    listMutedThreads,
    isThreadMuted,
    keepLive,
    setThreadPinned,
    listPinnedThreads,
    scheduleMessage,
    listScheduled,
    cancelScheduled,
    listDueMessages,
    getAutoReply,
    setAutoReply,
    claimAutoReply,
    listPushTargets,
    setPushOrigin,
    getPushState,
    setPushPrefs,
    recordPushResult,
    rotatePushSubscription,
    countPairFailures,
    recordPairFailure,
    hasSimilarInbound,
    getNotifyPlan,
    setNotifyPlan,
    openNotifyJob,
    nextNotifyStep,
    waitForNotifyJob,
    finishNotifyJob,
    confirmNotifyReceipt,
    reportNotifyJob,
    dueNotifyJobs,
  };
}

export type PhoneRepo = ReturnType<typeof createPhoneRepo>;
