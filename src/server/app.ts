import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import type { Pool } from 'pg';

import { loadConfig, type AppConfig } from './config';
import { createPool } from './db/pool';
import { applyMigrationsFromSql } from './db/migrate';
import { MIGRATIONS } from './db/migrations';
import { createRepo } from './db/repo';
import { createDemoAwareRepo } from './db/demoRepo';
import { SseHub } from './realtime/sseHub';
import { initWebPush } from './services/push';

import './types';
import { registerHealthRoutes } from './routes/health';
import { registerPairingRoutes } from './routes/pairing';
import { registerSmsRoutes } from './routes/sms';
import { registerContactsRoutes } from './routes/contacts';
import { registerPushRoutes } from './routes/push';
import { registerAndroidRoutes } from './routes/android';
import { registerPhoneRoutes } from './routes/phone';
import { registerTelegramRoutes } from './routes/telegram';
import { registerManageRoutes } from './routes/manage';

export type ApiRuntime = {
  app: FastifyInstance;
  cfg: AppConfig;
  repo: ReturnType<typeof createRepo>;
  pool: Pool | null;
  hub: SseHub;
};

let cachedRuntime: Promise<ApiRuntime> | null = null;

export function getApiRuntime() {
  if (!cachedRuntime) {
    cachedRuntime = buildApiRuntime().catch((err) => {
      // The next request tries again, instead of failing until this instance goes away.
      cachedRuntime = null;
      throw err;
    });
  }
  return cachedRuntime;
}

export async function buildApiRuntime(): Promise<ApiRuntime> {
  const cfg = loadConfig();

  let pool: Pool | null = null;
  let realRepo: ReturnType<typeof createRepo> | null = null;

  if (cfg.databaseUrl) {
    pool = createPool(cfg.databaseUrl) as unknown as Pool;
    await applyMigrationsFromSql(pool, MIGRATIONS);
    realRepo = createRepo(pool as any);
  }

  const repo = createDemoAwareRepo(realRepo, cfg.demo);

  if (cfg.vapid.enabled) {
    initWebPush({
      subject: cfg.vapid.subject!,
      publicKey: cfg.vapid.publicKey!,
      privateKey: cfg.vapid.privateKey!,
    });
  }

  const hub = new SseHub();
  hub.startPings(20_000);

  const app = Fastify({
    logger: process.env.NODE_ENV !== 'production',
    bodyLimit: 4 * 1024 * 1024,
  });

  await app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Api-Key', 'X-Pair-Token', 'Authorization', 'Ngrok-Skip-Browser-Warning'],
  });

  // --------- Auth hook ---------
  app.addHook('preHandler', async (req, reply) => {
    const pathname = req.url.split('?')[0];

    if (!pathname.startsWith('/api')) return;

    // Public endpoints
    if (
        pathname === '/api/health' ||
        pathname === '/api/vapidPublicKey' ||
        pathname === '/api/pair/complete' ||
        pathname === '/api/sms/stream' ||
        // Called by the service worker, which has no pair token; the old endpoint proves it.
        pathname === '/api/push/rotate' ||
        pathname === '/api/push/shown' ||
        pathname.startsWith('/api/telegram/webhook/')
    ) {
      return;
    }

    // Admin endpoints
    if (pathname === '/api/pair/start' || pathname.startsWith('/api/android/')) {
      const key = String((req.headers['x-api-key'] ?? '') as any).trim();
      if (!key || key !== cfg.apiKey) {
        return reply.code(401).send({ ok: false, error: 'Unauthorized' });
      }
      return;
    }

    // Pair token endpoints
    let token = String((req.headers['x-pair-token'] ?? '') as any).trim();

    // Support Authorization: Bearer <token>
    if (!token) {
      const auth = String((req.headers['authorization'] ?? '') as any);
      const m = auth.match(/^Bearer\s+(.+)$/i);
      if (m) token = m[1].trim();
    }

    if (!token) {
      return reply.code(401).send({ ok: false, error: 'Missing pair token' });
    }

    const pair = await repo.getPairByToken(token);
    if (!pair) {
      return reply.code(401).send({ ok: false, error: 'Invalid pair token' });
    }

    req.pairAuth = pair;
  });

  // --------- Routes ---------
  await registerHealthRoutes(app, cfg);
  await registerPairingRoutes(app, cfg, repo);
  await registerSmsRoutes(app, repo, hub);
  await registerContactsRoutes(app, repo, hub);
  await registerPushRoutes(app, cfg, repo);

  await registerAndroidRoutes(app, cfg, repo, hub);
  await registerPhoneRoutes(app, cfg, repo, hub);
  await registerTelegramRoutes(app, cfg, repo, hub);
  await registerManageRoutes(app, cfg, repo, pool as any, hub);

  await app.ready();

  return { app, cfg, repo, pool, hub };
}
