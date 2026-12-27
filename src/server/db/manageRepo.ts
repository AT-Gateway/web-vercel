import type { Pool } from 'pg';

/** What the devices of one pairing can see and do about the gateway itself. Everything here is limited to that pairing. */
export function createManageRepo(pool: Pool) {
  /** `tz`: minutes the asking device is ahead of UTC, so a day starts when it does there. */
  async function overview(pairingId: string, gatewayDeviceId: string, tz: number) {
    const day = `floor((ts_ms + $2::bigint * 60000) / 86400000.0)::bigint`;
    const [texts, week, others, queue] = await Promise.all([
      pool.query(
        `
        SELECT count(*) FILTER (WHERE direction = 'in')::int AS received,
               count(*) FILTER (WHERE direction = 'out')::int AS sent,
               count(*) FILTER (WHERE direction = 'out' AND status = 'failed')::int AS failed,
               min(ts_ms) AS oldest
        FROM messages WHERE pairing_id = $1
        `,
        [pairingId]
      ),
      pool.query(
        `
        SELECT ${day} AS day,
               count(*) FILTER (WHERE direction = 'in')::int AS received,
               count(*) FILTER (WHERE direction = 'out')::int AS sent
        FROM messages
        WHERE pairing_id = $1 AND ts_ms >= $3
        GROUP BY 1 ORDER BY 1
        `,
        [pairingId, tz, Date.now() - 8 * 86_400_000]
      ),
      pool.query(
        `
        SELECT (SELECT count(*)::int FROM conversations WHERE pairing_id = $1) AS conversations,
               (SELECT count(*)::int FROM calls WHERE pairing_id = $1) AS calls,
               (SELECT count(*)::int FROM contacts WHERE gateway_device_id = $2) AS contacts,
               (SELECT count(*)::int FROM pair_tokens WHERE pairing_id = $1) AS devices,
               (SELECT count(*)::int FROM scheduled_messages WHERE pairing_id = $1) AS scheduled
        `,
        [pairingId, gatewayDeviceId]
      ),
      pool.query(
        `
        SELECT count(*)::int AS waiting, min(m.ts_ms) AS since
        FROM outbox o JOIN messages m ON m.id = o.message_id
        WHERE m.pairing_id = $1 AND m.status = 'queued'
        `,
        [pairingId]
      ),
    ]);

    const byDay = new Map(week.rows.map((r: any) => [Number(r.day), r]));
    const today = Math.floor((Date.now() + tz * 60_000) / 86_400_000);
    const t = texts.rows[0] as any;
    const q = queue.rows[0] as any;
    return {
      counts: { received: t.received, sent: t.sent, failed: t.failed, ...others.rows[0] } as Record<string, number>,
      oldest: t.oldest === null ? null : Number(t.oldest),
      queue: { waiting: Number(q.waiting), since: q.since === null ? null : Number(q.since) },
      // Oldest first, always seven, also the quiet ones.
      week: Array.from({ length: 7 }, (_, i) => {
        const d = today - 6 + i;
        const row = byDay.get(d) as any;
        return { start: d * 86_400_000 - tz * 60_000, received: Number(row?.received ?? 0), sent: Number(row?.sent ?? 0) };
      }),
    };
  }

  async function devices(pairingId: string) {
    const r = await pool.query(
      `
      SELECT t.device_id, t.device_type, t.device_label,
             EXTRACT(EPOCH FROM t.created_at) * 1000 AS created_at_ms,
             EXTRACT(EPOCH FROM t.last_seen_at) * 1000 AS last_seen_at_ms,
             s.device_id IS NOT NULL AS has_push,
             EXTRACT(EPOCH FROM s.last_ok_at) * 1000 AS push_ok_at_ms,
             CASE WHEN s.last_error_at > COALESCE(s.last_ok_at, 'epoch') THEN s.last_error END AS push_error
      FROM pair_tokens t
      LEFT JOIN push_subscriptions s ON s.pairing_id = t.pairing_id AND s.device_id = t.device_id
      WHERE t.pairing_id = $1
      ORDER BY t.last_seen_at DESC NULLS LAST, t.created_at DESC
      LIMIT 100
      `,
      [pairingId]
    );
    return r.rows.map((row: any) => ({
      deviceId: String(row.device_id),
      deviceType: String(row.device_type),
      deviceLabel: row.device_label ? String(row.device_label) : null,
      createdAt: Number(row.created_at_ms),
      lastSeenAt: row.last_seen_at_ms ? Number(row.last_seen_at_ms) : null,
      // Web push of a browser; the iPhone app is told by the phone itself.
      push: row.has_push ? { okAt: row.push_ok_at_ms ? Number(row.push_ok_at_ms) : null, error: row.push_error ?? null } : null,
    }));
  }

  async function renameDevice(pairingId: string, deviceId: string, label: string) {
    const r = await pool.query('UPDATE pair_tokens SET device_label = $3 WHERE pairing_id = $1 AND device_id = $2', [pairingId, deviceId, label]);
    return (r.rowCount ?? 0) > 0;
  }

  async function signOutOthers(pairingId: string, keepDeviceId: string) {
    await pool.query('DELETE FROM push_subscriptions WHERE pairing_id = $1 AND device_id <> $2', [pairingId, keepDeviceId]);
    const r = await pool.query('DELETE FROM pair_tokens WHERE pairing_id = $1 AND device_id <> $2', [pairingId, keepDeviceId]);
    return r.rowCount ?? 0;
  }

  /** Texts the phone hasn't sent yet, and those that failed in the last 30 days. */
  async function queue(pairingId: string) {
    const r = await pool.query(
      `
      SELECT m.id, m.peer, m.body, m.body_is_encrypted, m.ts_ms, m.status, m.sim_slot_index,
             COALESCE(m.peer_tail, m.peer_norm, m.peer) AS thread_id,
             o.message_id IS NOT NULL AND o.claimed_at IS NULL AS can_cancel,
             (SELECT c.display_name FROM contacts c
               WHERE c.gateway_device_id = m.gateway_device_id AND (c.norm = m.peer_norm OR c.tail = m.peer_tail)
               LIMIT 1) AS peer_name
      FROM messages m LEFT JOIN outbox o ON o.message_id = m.id
      WHERE m.pairing_id = $1 AND m.direction = 'out'
        AND ((m.status = 'queued' AND o.message_id IS NOT NULL) OR (m.status = 'failed' AND m.ts_ms > $2))
      ORDER BY (m.status = 'queued') DESC, m.ts_ms DESC
      LIMIT 100
      `,
      [pairingId, Date.now() - 30 * 86_400_000]
    );
    return r.rows.map((row: any) => ({
      id: String(row.id),
      threadId: String(row.thread_id),
      peer: String(row.peer),
      peerName: row.peer_name ? String(row.peer_name) : null,
      body: row.body_is_encrypted ? 'Encrypted message' : String(row.body),
      ts: Number(row.ts_ms),
      status: String(row.status),
      sim: row.sim_slot_index === null ? null : Number(row.sim_slot_index),
      canCancel: row.can_cancel === true,
    }));
  }

  /**
   * Takes a waiting text back, unless the phone has already picked it up: then it may be on its way.
   * It is left as failed, which the caller removes like any other failed text.
   */
  async function takeBack(pairingId: string, id: string) {
    const r = await pool.query(
      `
      WITH taken AS (
        DELETE FROM outbox o USING messages m
        WHERE m.id = o.message_id AND m.id = $2 AND m.pairing_id = $1 AND m.status = 'queued' AND o.claimed_at IS NULL
        RETURNING o.message_id
      )
      UPDATE messages SET status = 'failed' WHERE id IN (SELECT message_id FROM taken)
      `,
      [pairingId, id]
    );
    return (r.rowCount ?? 0) > 0;
  }

  async function countOlder(pairingId: string, before: number) {
    const r = await pool.query(
      `
      SELECT (SELECT count(*)::int FROM messages WHERE pairing_id = $1 AND ts_ms < $2 AND status <> 'queued') AS messages,
             (SELECT count(*)::int FROM calls WHERE pairing_id = $1 AND started_at_ms < $2) AS calls
      `,
      [pairingId, before]
    );
    return { messages: Number(r.rows[0].messages), calls: Number(r.rows[0].calls) };
  }

  /** Only the server's copy: the phone keeps its own texts. */
  async function deleteOlder(pairingId: string, before: number) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const messages = await client.query(`DELETE FROM messages WHERE pairing_id = $1 AND ts_ms < $2 AND status <> 'queued' RETURNING peer`, [pairingId, before]);
      const peers = [...new Set(messages.rows.map((r: any) => String(r.peer)))];
      if (peers.length) {
        await client.query(
          `
          DELETE FROM conversations c
          WHERE c.pairing_id = $1 AND c.peer = ANY($2::text[])
            AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.pairing_id = c.pairing_id AND m.peer = c.peer)
          `,
          [pairingId, peers]
        );
      }
      const calls = await client.query('DELETE FROM calls WHERE pairing_id = $1 AND started_at_ms < $2', [pairingId, before]);
      await client.query('COMMIT');
      return { messages: messages.rowCount ?? 0, calls: calls.rowCount ?? 0 };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /** Every text, oldest first, a page at a time. */
  async function exportPage(pairingId: string, after: { ts: number; id: string } | null, limit: number) {
    const r = await pool.query(
      `
      SELECT m.id, m.ts_ms, m.direction, m.peer, m.body, m.body_is_encrypted, m.status, m.sim_slot_index,
             (SELECT c.display_name FROM contacts c
               WHERE c.gateway_device_id = m.gateway_device_id AND (c.norm = m.peer_norm OR c.tail = m.peer_tail)
               LIMIT 1) AS peer_name
      FROM messages m
      WHERE m.pairing_id = $1 AND ($2::bigint IS NULL OR (m.ts_ms, m.id) > ($2::bigint, $3::uuid))
      ORDER BY m.ts_ms, m.id
      LIMIT $4
      `,
      [pairingId, after?.ts ?? null, after?.id ?? null, limit]
    );
    return r.rows.map((row: any) => ({
      id: String(row.id),
      ts: Number(row.ts_ms),
      direction: String(row.direction),
      peer: String(row.peer),
      peerName: row.peer_name ? String(row.peer_name) : null,
      body: row.body_is_encrypted ? 'Encrypted message' : String(row.body),
      status: String(row.status),
      sim: row.sim_slot_index === null ? null : Number(row.sim_slot_index),
    }));
  }

  return { overview, devices, renameDevice, signOutOthers, queue, takeBack, countOlder, deleteOlder, exportPage };
}
