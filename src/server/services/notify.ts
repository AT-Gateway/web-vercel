import type { AppConfig } from '../config';
import type { createRepo } from '../db/repo';
import type { PushTarget } from '../db/phoneRepo';
import { inQuietHours, normalizePushPrefs, type PushPrefs } from '../../lib/pushPrefs';
import { sendPush } from './push';

type Repo = ReturnType<typeof createRepo>;

export type NoteKind = 'message' | 'call' | 'failed' | 'phone' | 'test';

export type Note = {
  kind: NoteKind;
  title: string;
  body: string;
  /** Replaces `title`/`body` on devices that hide message text. */
  privateTitle?: string;
  privateBody?: string;
  /** A newer notification with the same tag takes this one's place. */
  tag: string;
  /** Page the notification opens, e.g. "/?tid=…". */
  path: string;
  threadId?: string;
  peer?: string;
  peerName?: string | null;
  code?: string | null;
  /** Message or call id. */
  id?: string;
  ts: number;
  /** Seconds the push service keeps trying to reach a device that is offline. */
  ttl: number;
  /** The sender is a saved contact. */
  known?: boolean;
};

/** Push payloads are limited to about 4 KB once encrypted. */
const MAX_BODY = 700;

export function wants(prefs: PushPrefs, note: Note, now = Date.now()): boolean {
  if (note.kind === 'test') return true;
  if (inQuietHours(prefs, now)) {
    const through = (note.kind === 'message' && note.code && prefs.quiet.codes) || (note.kind === 'call' && prefs.quiet.calls);
    if (!through) return false;
  }
  switch (note.kind) {
    case 'call':
      return prefs.calls;
    case 'failed':
      return prefs.failures;
    case 'phone':
      return prefs.phone;
    case 'message':
      if (prefs.messages === 'off') return false;
      if (prefs.messages === 'codes') return Boolean(note.code);
      // A code from an unknown sender is almost always one you're waiting for.
      if (prefs.messages === 'known') return Boolean(note.known || note.code);
      return true;
  }
}

/**
 * One payload for every browser. Safari 18.4+ reads `web_push`/`notification` itself, so
 * a notification appears even if the service worker fails; `mutable` still lets the
 * worker improve it. Others get the same JSON as plain push data. Workers from before
 * this format read the top-level fields.
 */
export function buildPayload(note: Note, prefs: PushPrefs, origin: string, unread: number | null, receipt?: string) {
  const hide = !prefs.preview && note.kind !== 'test';
  const title = (hide && note.privateTitle) || note.title;
  const full = (hide && note.privateBody) || note.body;
  const body = full.length > MAX_BODY ? `${full.slice(0, MAX_BODY - 1)}…` : full;
  const code = note.code ?? null;
  const url = code ? `${note.path}${note.path.includes('?') ? '&' : '?'}code=${encodeURIComponent(code)}` : note.path;
  return {
    web_push: 8030,
    mutable: true,
    ...(unread === null ? {} : { app_badge: String(unread) }),
    notification: {
      title,
      body,
      navigate: new URL(url, origin).href,
      dir: 'auto',
      tag: note.tag,
      timestamp: note.ts,
      silent: false,
      ...(unread === null ? {} : { app_badge: String(unread) }),
      data: {
        kind: note.kind,
        path: note.path,
        threadId: note.threadId ?? null,
        id: note.id ?? null,
        code,
        hidden: hide,
        unread,
        // The worker says that it showed this; until then the next way is kept ready.
        ...(receipt ? { receipt } : {}),
      },
    },
    // Workers from before this format.
    title,
    body,
    peer: note.peer ?? '',
    threadId: note.threadId ?? '',
    code: hide ? null : code,
    ts: note.ts,
    unreadThreads: unread,
  };
}

export type NotifyResult = { deviceId: string; ok: boolean; status?: number; error?: string };

function explain(status: number | undefined): string {
  if (status === 404 || status === 410) return 'This browser stopped accepting notifications.';
  if (status === 401 || status === 403) return 'The push service rejected the server’s keys.';
  if (status === 413) return 'The notification was too large.';
  if (status === 429) return 'The push service asked us to slow down.';
  return status ? `The push service answered ${status}.` : 'Couldn’t reach the push service.';
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sends one notification to every device of the pairing that wants it. Never throws. */
export async function notifyPairing(
  deps: { repo: Repo; cfg: AppConfig; log?: { warn: (o: any, m?: string) => void } },
  pairingId: string,
  note: Note,
  opts: { host?: string | null; onlyDeviceId?: string; receipt?: string } = {}
): Promise<NotifyResult[]> {
  const { repo, cfg, log } = deps;
  if (!cfg.vapid.enabled) return [];
  try {
    const targets = (await repo.listPushTargets(pairingId))
      .filter((t) => !opts.onlyDeviceId || t.deviceId === opts.onlyDeviceId)
      .map((t) => ({ target: t, prefs: normalizePushPrefs(t.prefs) }))
      .filter(({ prefs }) => wants(prefs, note));
    if (targets.length === 0) return [];

    // The badge counts unread conversations plus missed calls, like the app itself does.
    const unread = await Promise.all([repo.countUnreadThreads(pairingId), repo.countMissedCalls(pairingId)])
      .then(([threads, calls]) => threads + calls)
      .catch(() => null);

    const fallback = cfg.telegram.publicBaseUrl ?? opts.host ?? 'localhost';
    const fallbackOrigin = /^https?:\/\//i.test(fallback) ? fallback : `https://${fallback}`;

    const send = async ({ target, prefs }: { target: PushTarget; prefs: PushPrefs }): Promise<NotifyResult> => {
      const payload = buildPayload(note, prefs, target.origin ?? fallbackOrigin, unread, opts.receipt);
      const options = { urgency: 'high' as const, TTL: note.ttl, timeout: 8_000 };
      let status: number | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await sendPush(target.subscription, payload, options);
          await repo.recordPushResult(pairingId, target.deviceId, null).catch(() => {});
          return { deviceId: target.deviceId, ok: true };
        } catch (err: any) {
          status = typeof err?.statusCode === 'number' ? err.statusCode : undefined;
          // Only a hiccup is worth a second try.
          if (status !== undefined && status !== 429 && status < 500) break;
          if (attempt === 0) await wait(600);
        }
      }
      const error = explain(status);
      log?.warn({ deviceId: target.deviceId, status }, 'Web push failed');
      if (status === 404 || status === 410) {
        await repo.deletePushSubscription(pairingId, target.deviceId).catch(() => {});
      } else {
        await repo.recordPushResult(pairingId, target.deviceId, error).catch(() => {});
      }
      return { deviceId: target.deviceId, ok: false, status, error };
    };

    return await Promise.all(targets.map(send));
  } catch (err) {
    log?.warn({ err }, 'Failed to send notifications');
    return [];
  }
}

/**
 * How a code is written so iPhones suggest it above the keyboard. iOS looks for one in the text of any
 * app's notification, and finds it next to English words; the text itself is often Persian, sometimes
 * with Persian digits.
 */
export function bodyWithCode(code: string | null, body: string): string {
  return code ? `Verification code: ${code}\n${body}` : body;
}

export function threadPath(threadId: string, peer: string): string {
  return `/?tid=${encodeURIComponent(threadId)}&peer=${encodeURIComponent(peer)}`;
}
