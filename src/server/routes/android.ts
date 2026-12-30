import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config';
import type { createRepo } from '../db/repo';
import type { SseHub } from '../realtime/sseHub';
import { deliver, deliverDue, reportFromApp } from '../services/deliver';
import { bodyWithCode, threadPath } from '../services/notify';
import { releaseDueMessages } from '../services/autoSend';
import { extractCode } from '../../lib/otp';
import { simLabel } from '../../lib/sim';
import { simsIn } from '../services/sendingSim';
import { showNumber } from '../../lib/phoneNumber';

/** A text the phone found in its inbox later than this isn't announced, only stored. */
const BACKFILL_NOTIFY_MS = 6 * 60 * 60 * 1000;
/** Poll pace: quick while someone is using an app (or a call rings), slow otherwise. */
const ACTIVE_POLL_MS = 3_000;
const IDLE_POLL_MS = 15_000;
/** While someone has the Controls screen open. */
const LIVE_POLL_MS = 1_000;
/** The phone was away at least this long before "back online" is worth a notification. */
const BACK_ONLINE_MS = 20 * 60_000;

function formatAway(ms: number): string {
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} minutes`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return hours === 1 ? '1 hour' : `${hours} hours`;
  return `${Math.round(hours / 24)} days`;
}

/** Names of notifications: a text's id, or "ring-"/"missed-" and a call's. */
function cleanKeys(input: unknown): string[] {
  return (Array.isArray(input) ? input : []).filter((k): k is string => typeof k === 'string' && /^[\w-]{8,80}$/.test(k)).slice(0, 50);
}

export async function registerAndroidRoutes(
  app: FastifyInstance,
  cfg: AppConfig,
  repo: ReturnType<typeof createRepo>,
  hub: SseHub
) {
  // Android -> server: inbound SMS
  app.post('/api/android/inbound-sms', async (req, reply) => {
    const body = (req.body ?? {}) as any;

    const id = body.id ? String(body.id).trim() : randomUUID();
    const gatewayDeviceId = String(body.gatewayDeviceId ?? '').trim();
    const pairingIdInput = body.pairingId ? String(body.pairingId).trim() : '';

    const from = String(body.from ?? '').trim();

    // plaintext is preferred; encrypted payload is kept for future.
    const plaintext = body.body !== undefined && body.body !== null ? String(body.body) : '';
    const enc = body.enc;

    const ts = typeof body.ts === 'number' ? Number(body.ts) : Date.now();
    // The SIM it came in on, only when Android itself named it: gateway apps before 1.1
    // guessed. Replies still use the SIM the person picked.
    const simKnown = body.simSource === 'system';
    const simSlotIndex = simKnown && (body.simSlotIndex === 0 || body.simSlotIndex === 1) ? Number(body.simSlotIndex) : null;
    const subscriptionId =
      simKnown && Number.isInteger(body.subscriptionId) && body.subscriptionId >= 0 && body.subscriptionId < 2 ** 31
        ? Number(body.subscriptionId)
        : null;

    if (!gatewayDeviceId || !from) {
      return reply.code(400).send({ ok: false, error: 'Missing gatewayDeviceId or from' });
    }

    // Resolve pairing id.
    let pairingId: string | null = null;

    if (pairingIdInput) {
      const p = await repo.getPairingById(pairingIdInput);
      if (p && p.gatewayDeviceId === gatewayDeviceId) {
        pairingId = p.id;
      }
    }

    if (!pairingId) {
      const latest = await repo.getLatestPairingForGateway(gatewayDeviceId);
      if (latest) {
        pairingId = latest.id;
      } else {
        // Auto-create a pairing so inbound messages are not orphaned.
        const newPairingId = randomUUID();
        await repo.createPairing({ pairingId: newPairingId, gatewayDeviceId, gatewayPubSpkiB64: 'AA==' });
        pairingId = newPairingId;
      }
    }

    const { norm, tail } = repo.normalizePhone(from);

    const bodyText = plaintext || (enc ? JSON.stringify(enc) : '');
    const bodyIsEncrypted = !plaintext && !!enc;

    if (pairingId && (await repo.isThreadBlocked(pairingId, from))) {
      return { ok: true, inserted: false, blocked: true };
    }

    // Read back from the phone's inbox after a gap: skip what already arrived normally.
    const backfill = body.backfill === true;
    if (backfill && pairingId && (await repo.hasSimilarInbound(pairingId, from, bodyText, ts))) {
      return { ok: true, inserted: false, duplicate: true };
    }

    const insert = await repo.tryInsertMessage({
      id,
      pairingId,
      gatewayDeviceId,
      peer: from,
      peerNorm: norm || null,
      peerTail: tail || null,
      direction: 'in',
      body: bodyText,
      bodyIsEncrypted,
      ts,
      status: 'received',
      deliveredAt: null,
      createdBy: 'android',
      simSlotIndex,
      subscriptionId,
    });

    // Even if it was a duplicate, reply ok (idempotent)
    if (pairingId) {
      // Include `threadId` so clients can merge different phone formats.
      hub.emit(pairingId, 'message', { id, peer: from, threadId: tail || norm || from, direction: 'in', ts });
    }

    // Push + Telegram only when inserted, and not for texts recovered long after they came.
    if (insert.inserted && pairingId && !(backfill && Date.now() - ts > BACKFILL_NOTIFY_MS)) {
      const threadId = tail || norm || from;
      // Verification codes are surfaced for one-tap copying in push and Telegram.
      const code = bodyIsEncrypted ? null : extractCode(bodyText);
      const [peerName, muted, phone] = await Promise.all([
        repo.lookupContactName(gatewayDeviceId, from).catch(() => null),
        repo.isThreadMuted(pairingId, threadId).catch(() => false),
        simSlotIndex === null ? null : repo.getPhoneStatus(gatewayDeviceId).catch(() => null),
      ]);

      // Muting is for chatter: a code from a muted sender still arrives.
      if (!muted || code) {
        const sender = peerName || showNumber(from);
        const title = peerName ? `${peerName} (${showNumber(from)})` : sender;
        const sim = simLabel(simSlotIndex, phone?.status?.sims);
        const telegramText = [
          code ? `🔐 Code: ${code}` : '📩 New SMS',
          '',
          `From: ${title}`,
          ...(sim ? [`Received on: ${sim}`] : []),
          `Gateway: ${gatewayDeviceId}`,
          '',
          bodyIsEncrypted ? '🔒 Encrypted message' : bodyText,
        ].join('\n');

        // Only a SIM that is in the phone can answer.
        const slots = await simsIn(repo, gatewayDeviceId);

        await deliver({ repo, cfg, log: req.log }, pairingId, id, {
          note: {
              kind: 'message',
              title: sender,
              body: bodyIsEncrypted ? 'New message' : bodyWithCode(code, bodyText),
              privateTitle: sender,
              privateBody: code ? 'Verification code' : 'New message',
              tag: `thread-${threadId}`,
              path: threadPath(threadId, from),
              threadId,
              peer: from,
              peerName,
              code,
              id,
              ts,
              // Stale codes aren't worth delivering hours later.
              ttl: code ? 600 : 86_400,
              known: Boolean(peerName),
          },
          host: req.headers.host ?? null,
          telegram: { text: telegramText, options: {
            replyMarkup: {
              inline_keyboard: [
                // Telegram's copy-text button copies the code with one tap.
                ...(code ? [[{ text: `📋 Copy ${code}`, copy_text: { text: code } }]] : []),
                ([0, 1] as const)
                  .filter((slot) => slots.length === 0 || slots.includes(slot))
                  .map((slot) => ({ text: `↩️ Reply · SIM ${slot + 1}`, callback_data: `r:${id}:${slot}` })),
                [
                  { text: '🕘 Recent chats', callback_data: 'tg:recent' },
                  { text: '⏸ Pause alerts', callback_data: `tg:pause:${pairingId}` },
                ],
              ],
            },
          } },
        });
      }
    }

    return { ok: true, inserted: insert.inserted };
  });

  // Android: claim outbox items
  app.get('/api/android/outbox', async (req, reply) => {
    const q = (req.query ?? {}) as any;
    const gatewayDeviceId = String(q.gatewayDeviceId ?? '').trim();
    const limit = Math.min(Number(q.limit ?? 10), 50);

    if (!gatewayDeviceId) return reply.code(400).send({ ok: false, error: 'Missing gatewayDeviceId' });

    const { previousIdleMs, active, live } = await repo.touchGatewayPoll(gatewayDeviceId);
    await releaseDueMessages(repo, hub, gatewayDeviceId).catch((err) => req.log.warn({ err }, 'Scheduled texts failed'));
    const outbox = await repo.claimOutbox(gatewayDeviceId, limit, cfg.claimTtlMs);
    // Older gateway apps don't know commands; leave them unclaimed so they expire visibly.
    const commands = String(q.commands ?? '') === '1' ? await repo.claimCommands(gatewayDeviceId) : [];

    if (previousIdleMs !== null && previousIdleMs > BACK_ONLINE_MS) {
      const pairing = await repo.getLatestPairingForGateway(gatewayDeviceId);
      if (pairing) {
        await deliver({ repo, cfg, log: req.log }, pairing.id, `online-${Date.now()}`, {
          note: {
            kind: 'phone',
            title: 'Phone is back online',
            body: `It was unreachable for ${formatAway(previousIdleMs)}. Waiting texts are being sent now.`,
            tag: 'phone-online',
            path: '/?open=phone',
            ts: Date.now(),
            ttl: 3_600,
          },
          telegram: null,
          host: req.headers.host ?? null,
        });
      }
    }

    const { plan, waiting } = await deliverDue({ repo, cfg, log: req.log }, gatewayDeviceId).catch((err) => {
      req.log.warn({ err }, 'Waiting notifications failed');
      return { plan: null, waiting: false };
    });

    return {
      ok: true,
      outbox,
      // What the phone has to know: whether the app may show anything, and whether to say how that went.
      ...(plan ? { notify: { app: plan.on.app, report: plan.way === 'first', wait: plan.wait } } : {}),
      commands: commands.map((c) => ({ id: c.id, kind: c.kind, args: c.args })),
      pollMs: live ? LIVE_POLL_MS : active || waiting || outbox.length > 0 || commands.length > 0 ? ACTIVE_POLL_MS : IDLE_POLL_MS,
    };
  });

  // The iPhone app told the phone that it showed something, or didn't answer in time.
  app.post('/api/android/notified', async (req, reply) => {
    const body = (req.body ?? {}) as any;
    const gatewayDeviceId = String(body.gatewayDeviceId ?? '').trim();
    const keys = cleanKeys(body.keys);
    if (!gatewayDeviceId || !keys.length) return reply.code(400).send({ ok: false, error: 'Missing gatewayDeviceId or keys' });
    const pairing = await repo.getLatestPairingForGateway(gatewayDeviceId);
    if (pairing) {
      for (const key of keys) await reportFromApp({ repo, cfg, log: req.log }, pairing.id, key, body.shown === true);
    }
    return { ok: true };
  });

  app.post('/api/android/outbox/status', async (req, reply) => {
    const body = (req.body ?? {}) as any;
    const id = String(body.id ?? '').trim();
    const status = String(body.status ?? '').trim();

    if (!id || (status !== 'sent' && status !== 'failed')) {
      return reply.code(400).send({ ok: false, error: 'Missing id or invalid status' });
    }

    const meta = await repo.getMessageMeta(id);
    if (!meta) return { ok: true };

    const changed = await repo.updateOutboxStatus(id, status as any);

    if (meta.pairingId) {
      const { norm, tail } = repo.normalizePhone(meta.peer);
      const threadId = tail || norm || meta.peer;
      hub.emit(meta.pairingId, 'status', { id, status, peer: meta.peer, threadId });

      if (changed && status === 'failed') {
        const name = (await repo.lookupContactName(meta.gatewayDeviceId, meta.peer).catch(() => null)) || showNumber(meta.peer);
        const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 160) : null;
        await deliver({ repo, cfg, log: req.log }, meta.pairingId, `failed-${id}`, {
          note: {
              kind: 'failed',
              title: `Not delivered to ${name}`,
              body: reason ?? 'Your text couldn’t be sent. Open the conversation to try again.',
              tag: `failed-${id}`,
              path: threadPath(threadId, meta.peer),
              threadId,
              peer: meta.peer,
              id,
              ts: Date.now(),
              ttl: 86_400,
          },
          telegram: { text: `⚠️ Not delivered to ${name}\n${reason ?? 'The text couldn’t be sent.'}` },
          host: req.headers.host ?? null,
        });
      }
    }

    return { ok: true };
  });

  app.post('/api/android/outbox/delivered', async (req, reply) => {
    const body = (req.body ?? {}) as any;
    const id = String(body.id ?? '').trim();
    const deliveredAt = typeof body.deliveredAt === 'number' ? Number(body.deliveredAt) : Date.now();

    if (!id) return reply.code(400).send({ ok: false, error: 'Missing id' });

    const meta = await repo.getMessageMeta(id);
    if (!meta) return { ok: true };

    await repo.markDelivered(id, deliveredAt);

    if (meta.pairingId) {
      const { norm, tail } = repo.normalizePhone(meta.peer);
      hub.emit(meta.pairingId, 'status', { id, status: 'sent', deliveredAt, peer: meta.peer, threadId: tail || norm || meta.peer });
    }

    return { ok: true };
  });

  // Android: contacts sync
  app.post('/api/android/contacts/sync', async (req, reply) => {
    const body = (req.body ?? {}) as any;
    const gatewayDeviceId = String(body.gatewayDeviceId ?? '').trim();
    const contacts = Array.isArray(body.contacts) ? body.contacts : [];

    if (!gatewayDeviceId) return reply.code(400).send({ ok: false, error: 'Missing gatewayDeviceId' });

    const normalized = contacts
      .map((c: any) => ({
        number: String(c?.number ?? '').trim(),
        name: String(c?.name ?? '').trim(),
      }))
      .filter((c: any) => c.number && c.name);

    await repo.replaceContactsForGateway(gatewayDeviceId, normalized);

    // Notify clients to refresh names
    const latest = await repo.getLatestPairingForGateway(gatewayDeviceId);
    if (latest) {
      hub.emit(latest.id, 'contacts', { ok: true });
    }

    return { ok: true, count: normalized.length };
  });
}
