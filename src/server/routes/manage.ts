import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { AppConfig } from '../config';
import { createManageRepo } from '../db/manageRepo';
import type { createRepo } from '../db/repo';
import type { SseHub } from '../realtime/sseHub';
import { notifyPairing } from '../services/notify';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = 86_400_000;
const MIN_DAYS = 30;
const EXPORT_PAGE = 1_000;

/** Looking after the gateway itself: devices, queue, Telegram chats and stored data. */
export async function registerManageRoutes(
  app: FastifyInstance,
  cfg: AppConfig,
  repo: ReturnType<typeof createRepo>,
  pool: Pool | null,
  hub: SseHub
) {
  const manage = pool ? createManageRepo(pool) : null;

  // Everyone who tries the demo shares one pairing: nobody may manage it.
  const mine = (req: FastifyRequest, reply: FastifyReply) => {
    const p = req.pairAuth!;
    if (manage && p.pairingId !== cfg.demo.pairingId) return { p, manage };
    reply.code(403).send({ ok: false, error: "This isn't available in the demo." });
    return null;
  };
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const days = (v: unknown) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= MIN_DAYS && n <= 3_650 ? n : null;
  };

  app.get('/api/manage/overview', async (req, reply) => {
    const me = mine(req, reply);
    if (!me) return reply;
    const raw = Number((req.query as any)?.tz);
    const tz = Number.isInteger(raw) && Math.abs(raw) <= 14 * 60 ? raw : 0;
    const began = Date.now();
    const [found, idleMs] = await Promise.all([
      me.manage.overview(me.p.pairingId, me.p.gatewayDeviceId, tz),
      repo.getGatewayIdleMs(me.p.gatewayDeviceId),
    ]);
    return { ok: true, ...found, gatewayIdleMs: idleMs, databaseMs: Date.now() - began };
  });

  app.get('/api/manage/devices', async (req, reply) => {
    const me = mine(req, reply);
    if (!me) return reply;
    return { ok: true, thisDevice: me.p.deviceId, devices: await me.manage.devices(me.p.pairingId) };
  });

  app.post('/api/manage/devices/rename', async (req, reply) => {
    const me = mine(req, reply);
    if (!me) return reply;
    const { deviceId, label } = (req.body ?? {}) as any;
    const name = text(label, 60);
    if (!text(deviceId, 200) || !name) return reply.code(400).send({ ok: false, error: 'Enter a name first.' });
    if (!(await me.manage.renameDevice(me.p.pairingId, deviceId, name))) return reply.code(404).send({ ok: false, error: 'That device is gone.' });
    return { ok: true };
  });

  app.post('/api/manage/devices/sign-out-others', async (req, reply) => {
    const me = mine(req, reply);
    if (!me) return reply;
    if ((req.body as any)?.confirm !== true) return reply.code(400).send({ ok: false, error: 'Missing confirmation' });
    const signedOut = await me.manage.signOutOthers(me.p.pairingId, me.p.deviceId);
    // The phone then asks who still has access, and drops the direct links of the others.
    await repo.createCommand({ pairingId: me.p.pairingId, gatewayDeviceId: me.p.gatewayDeviceId, kind: 'refresh', args: {} }).catch(() => {});
    return { ok: true, signedOut };
  });

  app.post('/api/manage/devices/push-off', async (req, reply) => {
    const me = mine(req, reply);
    if (!me) return reply;
    const deviceId = text((req.body as any)?.deviceId, 200);
    if (!deviceId) return reply.code(400).send({ ok: false, error: 'Missing deviceId' });
    await repo.deletePushSubscription(me.p.pairingId, deviceId);
    return { ok: true };
  });

  app.post('/api/manage/devices/push-test', async (req, reply) => {
    const me = mine(req, reply);
    if (!me) return reply;
    const deviceId = text((req.body as any)?.deviceId, 200);
    if (!deviceId) return reply.code(400).send({ ok: false, error: 'Missing deviceId' });
    const [result] = await notifyPairing(
      { repo, cfg, log: req.log },
      me.p.pairingId,
      {
        kind: 'test',
        title: 'Notifications work',
        body: 'Someone sent this test from another device.',
        tag: 'test',
        path: '/',
        ts: Date.now(),
        ttl: 120,
      },
      { host: req.headers.host, onlyDeviceId: deviceId }
    );
    if (!result) return reply.code(409).send({ ok: false, error: 'Notifications are off in that browser.' });
    // Not a 5xx: the reason comes from the push service and is worth reading.
    if (!result.ok) return reply.code(422).send({ ok: false, error: result.error ?? 'The push service refused it.' });
    return { ok: true };
  });

  app.get('/api/manage/queue', async (req, reply) => {
    const me = mine(req, reply);
    if (!me) return reply;
    return { ok: true, items: await me.manage.queue(me.p.pairingId) };
  });

  app.post('/api/manage/queue/:id/cancel', async (req, reply) => {
    const me = mine(req, reply);
    if (!me) return reply;
    const id = String((req.params as any)?.id ?? '');
    if (!UUID_RE.test(id)) return reply.code(400).send({ ok: false, error: 'Invalid id' });
    if (!(await me.manage.takeBack(me.p.pairingId, id))) {
      return reply.code(409).send({ ok: false, error: 'The phone already picked this one up.' });
    }
    await repo.deleteFailedOutbound(me.p.pairingId, id);
    hub.emit(me.p.pairingId, 'chats', { id });
    return { ok: true };
  });

  app.post('/api/manage/telegram/chat', async (req, reply) => {
    const me = mine(req, reply);
    if (!me) return reply;
    const body = (req.body ?? {}) as any;
    const chatId = text(body.chatId, 64);
    if (!chatId || !['pause', 'resume', 'remove'].includes(body.action)) return reply.code(400).send({ ok: false, error: 'Unknown action' });
    if (body.action === 'remove') await repo.deleteTelegramSubscription(me.p.pairingId, chatId);
    else await repo.setTelegramSubscriptionEnabled(me.p.pairingId, chatId, body.action === 'resume');
    return { ok: true };
  });

  app.get('/api/manage/cleanup', async (req, reply) => {
    const me = mine(req, reply);
    if (!me) return reply;
    const n = days((req.query as any)?.days);
    if (!n) return reply.code(400).send({ ok: false, error: `Choose at least ${MIN_DAYS} days.` });
    return { ok: true, ...(await me.manage.countOlder(me.p.pairingId, Date.now() - n * DAY)) };
  });

  app.post('/api/manage/cleanup', async (req, reply) => {
    const me = mine(req, reply);
    if (!me) return reply;
    const body = (req.body ?? {}) as any;
    const n = days(body.days);
    if (!n || body.confirm !== true) return reply.code(400).send({ ok: false, error: 'Missing confirmation' });
    const deleted = await me.manage.deleteOlder(me.p.pairingId, Date.now() - n * DAY);
    hub.emit(me.p.pairingId, 'chats', {});
    return { ok: true, ...deleted };
  });

  app.get('/api/manage/export', async (req, reply) => {
    const me = mine(req, reply);
    if (!me) return reply;
    const q = req.query as any;
    const ts = Number(q?.after);
    const id = String(q?.afterId ?? '');
    const after = Number.isFinite(ts) && UUID_RE.test(id) ? { ts, id } : null;
    const messages = await me.manage.exportPage(me.p.pairingId, after, EXPORT_PAGE);
    reply.header('Cache-Control', 'no-store');
    return { ok: true, messages, more: messages.length === EXPORT_PAGE };
  });
}
