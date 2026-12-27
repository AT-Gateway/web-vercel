import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config';
import type { createRepo } from '../db/repo';
import { normalizePushPrefs } from '../../lib/pushPrefs';
import { normalizePlan } from '../../lib/notifyPlan';
import { notifyPairing } from '../services/notify';
import { getTelegramRecipientsForPairing } from '../telegram/recipients';

function validSubscription(s: any): boolean {
  return Boolean(
    s &&
      typeof s.endpoint === 'string' &&
      /^https:\/\//.test(s.endpoint) &&
      s.endpoint.length < 2048 &&
      typeof s.keys?.p256dh === 'string' &&
      typeof s.keys?.auth === 'string'
  );
}

/** Only an http(s) origin is kept: it becomes the link inside the notification. */
function cleanOrigin(v: unknown): string | null {
  try {
    const u = new URL(String(v ?? ''));
    return u.protocol === 'https:' || u.hostname === 'localhost' ? u.origin : null;
  } catch {
    return null;
  }
}

export async function registerPushRoutes(app: FastifyInstance, cfg: AppConfig, repo: ReturnType<typeof createRepo>) {
  // Every demo visitor shares one token, so there the browser says which device it is.
  const deviceOf = (req: FastifyRequest) => {
    const p = req.pairAuth!;
    if (p.pairingId !== cfg.demo.pairingId) return p.deviceId;
    return String((req.body as any)?.deviceId ?? (req.query as any)?.deviceId ?? '').trim() || p.deviceId;
  };

  app.post('/api/push/subscribe', async (req, reply) => {
    const p = req.pairAuth!;
    if (!cfg.vapid.enabled) {
      return reply.code(400).send({ ok: false, error: 'Push is not configured on the server (missing VAPID keys).' });
    }

    const { subscription } = (req.body ?? {}) as any;
    if (!validSubscription(subscription)) {
      return reply.code(400).send({ ok: false, error: 'Missing or invalid subscription' });
    }

    const deviceId = deviceOf(req);
    await repo.upsertPushSubscription(p.pairingId, deviceId, subscription);
    await repo.setPushOrigin(p.pairingId, deviceId, cleanOrigin(req.headers.origin));
    return { ok: true };
  });

  app.post('/api/push/unsubscribe', async (req) => {
    await repo.deletePushSubscription(req.pairAuth!.pairingId, deviceOf(req));
    return { ok: true };
  });

  // Public: the browser replaced its subscription while the app was closed.
  app.post('/api/push/rotate', async (req, reply) => {
    const { oldEndpoint, subscription } = (req.body ?? {}) as any;
    if (typeof oldEndpoint !== 'string' || !oldEndpoint || !validSubscription(subscription)) {
      return reply.code(400).send({ ok: false, error: 'Missing oldEndpoint or subscription' });
    }
    return { ok: true, replaced: await repo.rotatePushSubscription(oldEndpoint, subscription) };
  });

  // Public: the worker showed a notification. The receipt is random and was only sent to that browser.
  app.post('/api/push/shown', async (req) => {
    const receipt = String((req.body as any)?.receipt ?? '');
    if (/^[0-9a-f-]{36}$/i.test(receipt)) await repo.confirmNotifyReceipt(receipt);
    return { ok: true };
  });

  app.get('/api/notify/settings', async (req) => {
    const { pairingId } = req.pairAuth!;
    const [plan, targets, telegram] = await Promise.all([
      repo.getNotifyPlan(pairingId),
      cfg.vapid.enabled ? repo.listPushTargets(pairingId) : [],
      getTelegramRecipientsForPairing(cfg, repo, pairingId),
    ]);
    // How many browsers and chats there are: with none, that way leads nowhere.
    return { ok: true, plan: normalizePlan(plan), ready: { web: targets.length, telegram: telegram.recipients.length } };
  });

  app.post('/api/notify/settings', async (req) => {
    const plan = normalizePlan((req.body as any)?.plan);
    await repo.setNotifyPlan(req.pairAuth!.pairingId, plan);
    return { ok: true, plan };
  });

  app.get('/api/push/settings', async (req) => {
    const s = await repo.getPushState(req.pairAuth!.pairingId, deviceOf(req));
    return {
      ok: true,
      configured: cfg.vapid.enabled,
      subscribed: s.subscribed,
      prefs: normalizePushPrefs(s.prefs),
      lastOkAt: s.lastOkAt,
      lastError: s.lastError,
      lastErrorAt: s.lastErrorAt,
    };
  });

  app.post('/api/push/settings', async (req) => {
    const prefs = normalizePushPrefs((req.body as any)?.prefs);
    await repo.setPushPrefs(req.pairAuth!.pairingId, deviceOf(req), prefs);
    return { ok: true, prefs };
  });

  /** Sends a real notification to this device only, and says what the push service answered. */
  app.post('/api/push/test', async (req, reply) => {
    if (!cfg.vapid.enabled) {
      return reply.code(400).send({ ok: false, error: 'Push is not configured on the server (missing VAPID keys).' });
    }
    const [result] = await notifyPairing(
      { repo, cfg, log: req.log },
      req.pairAuth!.pairingId,
      {
        kind: 'test',
        title: 'Notifications work',
        body: 'New texts and calls on your phone will show up like this.',
        tag: 'test',
        path: '/',
        ts: Date.now(),
        ttl: 120,
      },
      { host: req.headers.host, onlyDeviceId: deviceOf(req) }
    );
    if (!result) {
      return reply.code(409).send({ ok: false, error: 'This device isn’t registered. Turn notifications off and on.' });
    }
    if (!result.ok) return reply.code(502).send({ ok: false, error: result.error, delivered: false });
    return { ok: true };
  });
}
