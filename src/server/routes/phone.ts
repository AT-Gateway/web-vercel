import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config';
import type { createRepo } from '../db/repo';
import type { CallState, CommandKind } from '../db/phoneRepo';
import type { SseHub } from '../realtime/sseHub';
import { telegramAlert } from '../services/alerts';
import { notifyPairing } from '../services/notify';
import { checkControl, isControlKind, normalizeAutoReply, PRIVATE_KINDS } from '../../lib/controls';
import { checkUssd } from '../../lib/ussd';
import { simLabel } from '../../lib/sim';
import { autoReplyToMissedCall } from '../services/autoSend';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMMANDS: CommandKind[] = ['refresh', 'ring', 'stop_ring', 'sync_contacts', 'ussd', 'decline_call'];
const CALL_STATES: CallState[] = ['ringing', 'answered', 'missed', 'declined', 'outgoing'];
/** A ringing report later than this is history, not something to pick up a phone for. */
const RING_FRESH_MS = 60_000;
const MISSED_NOTIFY_MS = 6 * 60 * 60 * 1000;
/** "Sorry I missed your call" is only worth sending right after it. */
const AUTO_REPLY_MS = 10 * 60_000;
/** Lists (notifications, apps) are longer than a sentence. */
const MAX_RESULT = 60_000;

export async function registerPhoneRoutes(
  app: FastifyInstance,
  cfg: AppConfig,
  repo: ReturnType<typeof createRepo>,
  hub: SseHub
) {
  // ---------------- phone -> server (X-Api-Key) ----------------

  app.post('/api/android/status', async (req, reply) => {
    const body = (req.body ?? {}) as any;
    const gatewayDeviceId = String(body.gatewayDeviceId ?? '').trim();
    const status = body.status;
    if (!gatewayDeviceId || !status || typeof status !== 'object' || Array.isArray(status)) {
      return reply.code(400).send({ ok: false, error: 'Missing gatewayDeviceId or status' });
    }
    if (JSON.stringify(status).length > 8_000) return reply.code(413).send({ ok: false, error: 'Status too large' });
    await repo.savePhoneStatus(gatewayDeviceId, status);
    const devices = await repo.listActiveDeviceIds(gatewayDeviceId);

    const battery = typeof status.battery === 'number' ? status.battery : null;
    if (battery !== null) {
      if (status.charging === true || battery > 25) {
        await repo.clearBatteryAlert(gatewayDeviceId);
      } else {
        const level = battery <= 10 ? 10 : battery <= 20 ? 20 : null;
        const pairing = level === null ? null : await repo.getLatestPairingForGateway(gatewayDeviceId);
        if (level !== null && pairing && (await repo.claimBatteryAlert(gatewayDeviceId, level))) {
          const title = `Phone battery is at ${battery}%`;
          const text = 'Charge it soon, or texts and calls will stop arriving.';
          await Promise.all([
            notifyPairing(
              { repo, cfg, log: req.log },
              pairing.id,
              { kind: 'phone', title, body: text, tag: 'phone-battery', path: '/?open=phone', ts: Date.now(), ttl: 3_600 },
              { host: req.headers.host }
            ),
            telegramAlert({ repo, cfg, log: req.log }, pairing.id, `🪫 ${title}\n${text}`),
          ]);
        }
      }
    }
    return { ok: true, devices };
  });

  // A text the phone sent for a device connected to it directly, added to the history.
  app.post('/api/android/direct-sent', async (req, reply) => {
    const body = (req.body ?? {}) as any;
    const id = String(body.id ?? '').trim().toLowerCase();
    const gatewayDeviceId = String(body.gatewayDeviceId ?? '').trim();
    const peer = String(body.to ?? '').trim().slice(0, 64);
    const text = String(body.body ?? '').trim();
    const ts = Number(body.ts);
    const status = body.status === 'failed' ? 'failed' : body.status === 'sent' ? 'sent' : null;
    if (!UUID_RE.test(id) || !gatewayDeviceId || !peer || !text || text.length > 5_000 || !(ts > 0) || !status) {
      return reply.code(400).send({ ok: false, error: 'Missing or invalid message fields' });
    }
    const pairing = await repo.getLatestPairingForGateway(gatewayDeviceId);
    if (!pairing) return { ok: true, stored: false };
    const { norm, tail } = repo.normalizePhone(peer);
    const { inserted } = await repo.recordSentMessage({
      id,
      pairingId: pairing.id,
      gatewayDeviceId,
      peer,
      peerNorm: norm || null,
      peerTail: tail || null,
      body: text,
      ts: Math.floor(Math.min(ts, Date.now())),
      status,
      simSlotIndex: body.simSlotIndex === 1 ? 1 : 0,
    });
    // It also reached the server the usual way: that copy just needs its outcome.
    if (!inserted) await repo.updateOutboxStatus(id, status);
    hub.emit(pairing.id, 'message', { id, peer, threadId: tail || norm || peer, direction: 'out', ts, status });
    return { ok: true, stored: inserted };
  });

  app.post('/api/android/call', async (req, reply) => {
    const body = (req.body ?? {}) as any;
    const id = String(body.id ?? '').trim().toLowerCase();
    const gatewayDeviceId = String(body.gatewayDeviceId ?? '').trim();
    const state = body.state as CallState;
    const peer = String(body.from ?? '').trim().slice(0, 64);
    const startedAt = Number(body.startedAt);
    const durationS = Number.isFinite(body.durationS) && body.durationS >= 0 ? Math.round(body.durationS) : null;
    if (!UUID_RE.test(id) || !gatewayDeviceId || !CALL_STATES.includes(state) || !Number.isFinite(startedAt)) {
      return reply.code(400).send({ ok: false, error: 'Missing or invalid call fields' });
    }

    const pairing = await repo.getLatestPairingForGateway(gatewayDeviceId);
    if (!pairing) return { ok: true, stored: false };

    const { changed } = await repo.upsertCall({
      id,
      pairingId: pairing.id,
      gatewayDeviceId,
      peer,
      state,
      startedAt: Math.floor(startedAt),
      durationS,
      simSlotIndex: body.simSlotIndex === 0 || body.simSlotIndex === 1 ? body.simSlotIndex : null,
    });
    if (!changed) return { ok: true, stored: true };
    hub.emit(pairing.id, 'calls', { id, state });

    const age = Date.now() - startedAt;
    const ringing = state === 'ringing' && age < RING_FRESH_MS;
    const missed = state === 'missed' && age < MISSED_NOTIFY_MS;
    if ((ringing || missed) && !(peer && (await repo.isThreadBlocked(pairing.id, peer)))) {
      const name = peer ? await repo.lookupContactName(gatewayDeviceId, peer).catch(() => null) : null;
      if (missed && peer && age < AUTO_REPLY_MS) {
        await autoReplyToMissedCall(repo, hub, { pairingId: pairing.id, gatewayDeviceId, peer, known: Boolean(name) }).catch(
          (err) => req.log.warn({ err }, 'Automatic reply failed')
        );
      }
      const who = name ?? (peer || 'Hidden number');
      const phone = await repo.getPhoneStatus(gatewayDeviceId).catch(() => null);
      // With one SIM in the phone there is nothing to tell apart.
      const sims = phone?.status?.sims;
      const sim = Array.isArray(sims) && sims.length > 1 ? simLabel(body.simSlotIndex, sims) : null;
      const detail = [name ? peer : '', sim].filter(Boolean).join(' · ');
      await Promise.all([
        notifyPairing(
          { repo, cfg, log: req.log },
          pairing.id,
          {
            kind: 'call',
            title: ringing ? `📞 ${who} is calling` : `Missed call from ${who}`,
            body: ringing
              ? [detail, 'Ringing on your phone now.'].filter(Boolean).join(' · ')
              : detail || 'Tap to see your calls.',
            // The missed call takes the place of the ringing one.
            tag: `call-${id}`,
            path: '/?open=calls',
            peer,
            id,
            ts: Math.floor(startedAt),
            ttl: ringing ? 30 : 86_400,
            known: Boolean(name),
          },
          { host: req.headers.host }
        ),
        telegramAlert(
          { repo, cfg, log: req.log },
          pairing.id,
          `${ringing ? '📞 Incoming call' : '📵 Missed call'}\n${who}${detail ? ` (${detail})` : ''}`
        ),
      ]);
    }
    return { ok: true, stored: true };
  });

  app.post('/api/android/command/result', async (req, reply) => {
    const body = (req.body ?? {}) as any;
    const id = String(body.id ?? '').trim();
    const gatewayDeviceId = String(body.gatewayDeviceId ?? '').trim();
    if (!UUID_RE.test(id) || !gatewayDeviceId) return reply.code(400).send({ ok: false, error: 'Missing id' });
    const result = typeof body.result === 'string' ? body.result.trim().slice(0, MAX_RESULT) || null : null;
    await repo.finishCommand(gatewayDeviceId, id, body.ok === true, result);
    return { ok: true };
  });

  // ---------------- paired devices ----------------

  app.get('/api/phone', async (req) => {
    const { gatewayDeviceId } = req.pairAuth!;
    if (String((req.query as any)?.live ?? '') === '1') await repo.keepLive(gatewayDeviceId);
    const s = await repo.getPhoneStatus(gatewayDeviceId);
    return { ok: true, ...s };
  });

  app.post('/api/phone/command', async (req, reply) => {
    const p = req.pairAuth!;
    const body = (req.body ?? {}) as any;
    const kind = body.kind as CommandKind;
    if (!COMMANDS.includes(kind) && !isControlKind(kind)) return reply.code(400).send({ ok: false, error: 'Unknown action' });

    const args: Record<string, unknown> = {};
    if (isControlKind(kind)) {
      const check = checkControl(kind, body);
      if (!check.ok) return reply.code(400).send({ ok: false, error: check.error });
      Object.assign(args, check.args);
    }
    if (kind === 'direct_pair') {
      // Who is asking comes from the token, never from the request.
      args.device = p.deviceId;
      args.name = p.deviceLabel ?? 'A device';
    }
    if (kind === 'ussd') {
      const check = checkUssd(String(body.code ?? ''));
      if (!check.ok) return reply.code(400).send({ ok: false, error: check.error });
      args.code = check.code;
      args.sim = body.sim === 1 ? 1 : 0;
    }
    if (kind === 'decline_call') {
      const callId = String(body.callId ?? '').trim().toLowerCase();
      if (!UUID_RE.test(callId)) return reply.code(400).send({ ok: false, error: 'Missing callId' });
      args.callId = callId;
    }

    const id = await repo.createCommand({ pairingId: p.pairingId, gatewayDeviceId: p.gatewayDeviceId, kind, args });
    return { ok: true, id };
  });

  app.get('/api/phone/command/:id', async (req, reply) => {
    const id = String((req.params as any)?.id ?? '');
    const command = UUID_RE.test(id) ? await repo.getCommand(req.pairAuth!.pairingId, id) : null;
    if (!command) return reply.code(404).send({ ok: false, error: 'Action not found' });
    if (PRIVATE_KINDS.includes(command.kind)) reply.header('Cache-Control', 'no-store');
    return { ok: true, status: command.status, result: command.result };
  });

  app.get('/api/phone/auto-reply', async (req) => {
    return { ok: true, autoReply: normalizeAutoReply(await repo.getAutoReply(req.pairAuth!.pairingId)) };
  });

  app.post('/api/phone/auto-reply', async (req) => {
    const autoReply = normalizeAutoReply((req.body as any)?.autoReply);
    await repo.setAutoReply(req.pairAuth!.pairingId, autoReply);
    return { ok: true, autoReply };
  });

  app.get('/api/calls', async (req) => {
    const p = req.pairAuth!;
    const q = (req.query ?? {}) as any;
    const limit = Math.floor(Math.min(Math.max(Number(q.limit ?? 50) || 50, 1), 200));
    const before = Number(q.before);
    const calls = await repo.listCalls(p.pairingId, limit, Number.isFinite(before) && before > 0 ? Math.floor(before) : null);
    return { ok: true, calls };
  });

  app.post('/api/calls/seen', async (req) => {
    const p = req.pairAuth!;
    await repo.markCallsSeen(p.pairingId);
    hub.emit(p.pairingId, 'calls', { seen: true });
    return { ok: true };
  });
}
