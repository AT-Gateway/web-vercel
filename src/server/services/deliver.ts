import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config';
import type { createRepo } from '../db/repo';
import type { NotifyJob } from '../db/phoneRepo';
import { normalizePlan, type Channel, type NotifyPlan } from '../../lib/notifyPlan';
import { telegramAlert } from './alerts';
import { notifyPairing, type Note } from './notify';
import type { TelegramSendOptions } from './telegram';

type Deps = {
  repo: ReturnType<typeof createRepo>;
  cfg: AppConfig;
  log?: { warn: (o: any, m?: string) => void };
};

/** Everything needed to send it later, when an earlier way turned out not to work. */
export type Parcel = {
  note: Note;
  telegram: { text: string; options?: TelegramSendOptions } | null;
  host: string | null;
};

/** A call that rang longer ago than this is no longer ringing. */
const RING_MS = 60_000;
const RING_WAIT_S = 5;
const isRing = (p: Parcel) => p.note.kind === 'call' && p.note.ttl <= RING_MS / 1000;

/** The iPhone app shows texts and calls itself, told by the phone. The rest it never hears of. */
const appCan = (note: Note) => note.kind === 'message' || note.kind === 'call';

function waysFor(plan: NotifyPlan, parcel: Parcel): Channel[] {
  return plan.order.filter(
    (c) => plan.on[c] && (c !== 'app' || appCan(parcel.note)) && (c !== 'telegram' || parcel.telegram !== null)
  );
}

/** Returns whether it got through, as far as the sending side can tell. */
async function send(deps: Deps, pairingId: string, way: Channel, parcel: Parcel, receipt?: string): Promise<boolean> {
  if (way === 'web') {
    const results = await notifyPairing(deps, pairingId, parcel.note, { host: parcel.host, receipt });
    return results.some((r) => r.ok);
  }
  if (way === 'telegram' && parcel.telegram) {
    return telegramAlert(deps, pairingId, parcel.telegram.text, parcel.telegram.options);
  }
  return false;
}

/**
 * Announces something the way this pairing wants it: everywhere at once, or one way after
 * another until one works. `key` names it for the phone and the apps that report back.
 */
export async function deliver(deps: Deps, pairingId: string, key: string, parcel: Parcel): Promise<void> {
  try {
    const plan = normalizePlan(await deps.repo.getNotifyPlan(pairingId));
    const ways = waysFor(plan, parcel);
    const everywhere =
      plan.way === 'all' ||
      (plan.codesEverywhere && Boolean(parcel.note.code)) ||
      (plan.callsEverywhere && parcel.note.kind === 'call');
    // The app isn't told from here: the phone does that itself, at the same moment.
    const all = () => Promise.all(ways.map((w) => send(deps, pairingId, w, parcel)));
    if (everywhere || ways.length < 2) {
      await all();
      return;
    }
    const job = await deps.repo.openNotifyJob({
      pairingId, key, token: randomUUID(), parcel, ways,
      // Someone who is being called can't wait as long.
      waitS: isRing(parcel) ? Math.min(plan.wait, RING_WAIT_S) : plan.wait,
    });
    // Nowhere to remember it (the demo): better twice than not at all.
    if (!job) await all();
    else if (!job.done) await attempt(deps, job);
  } catch (err) {
    deps.log?.warn({ err }, 'Failed to deliver a notification');
  }
}

/** Tries the way whose turn it is, and goes on to the next as long as that is known to fail at once. */
async function attempt(deps: Deps, first: NotifyJob): Promise<void> {
  let job: NotifyJob | null = first;
  while (job) {
    const way: Channel | undefined = job.ways[job.step];
    const parcel = job.parcel as Parcel | null;
    if (!way || !parcel) return;
    if (isRing(parcel) && Date.now() - parcel.note.ts > RING_MS) {
      return deps.repo.finishNotifyJob(job.pairingId, job.key);
    }
    // Waiting for the phone to say whether the app showed it. It may have said so already.
    if (way === 'app' && !job.appFailed) return;
    const isLast = job.step === job.ways.length - 1;
    if (way !== 'app') {
      const ok = await send(deps, job.pairingId, way, parcel, isLast ? undefined : job.token);
      // Telegram's own answer is certain. A push service only promises to try: wait for the browser's word.
      if (isLast || (ok && way === 'telegram')) return deps.repo.finishNotifyJob(job.pairingId, job.key);
      if (ok) return deps.repo.waitForNotifyJob(job.pairingId, job.key, job.step);
    }
    job = await deps.repo.nextNotifyStep(job.pairingId, job.key, job.step);
  }
}

/** With each round of the phone: whatever got no confirmation in time goes the next way. */
export async function deliverDue(deps: Deps, gatewayDeviceId: string): Promise<{ plan: NotifyPlan; waiting: boolean }> {
  const round = await deps.repo.dueNotifyJobs(gatewayDeviceId);
  await Promise.all(
    round.due.map((job) =>
      attempt(deps, job).catch((err) => deps.log?.warn({ err }, 'Failed to pass on a notification'))
    )
  );
  return { plan: normalizePlan(round.plan), waiting: round.waiting };
}

/** The iPhone app showed it, or couldn't. */
export async function reportFromApp(deps: Deps, pairingId: string, key: string, shown: boolean): Promise<void> {
  const job = await deps.repo.reportNotifyJob(pairingId, key, shown);
  if (!job || job.done || shown || job.ways[job.step] !== 'app') return;
  await attempt(deps, job);
}
