import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config';
import { normalizePhone } from '../utils/phone';
import type { CallRow, CallState, CommandRow, PhoneRepo, ScheduledRow } from './phoneRepo';

type DemoDeps = {
  cfg: AppConfig['demo'];
  real: PhoneRepo | null;
  contactName: (peer: string) => string | null;
  pushSubscriptions: () => Array<{ deviceId: string; subscription: any }>;
};

/** Demo answers for everything in phoneRepo; anything that isn't the demo goes to the real one. */
export function createDemoPhone({ cfg, real, contactName, pushSubscriptions }: DemoDeps): PhoneRepo {
  const now = Date.now();
  const muted = new Set<string>();
  const pinned = new Set<string>();
  let scheduled: ScheduledRow[] = [];
  let autoReply: unknown = null;
  let notifyPlan: unknown = null;
  /** Each SIM's network, and what it would be on with that. */
  const modes = ['auto', '3g_2g'];
  const networkOf = (mode: string) => (mode === '2g' ? '2G' : mode.startsWith('3g') ? '3G' : '4G');
  const controls: Record<string, unknown> = {
    ringVolume: 70,
    mediaVolume: 40,
    alarmVolume: 80,
    notificationVolume: 60,
    callVolume: 60,
    vibrateOnRing: true,
    touchSounds: false,
    touchVibration: true,
    autoSync: true,
    batterySaver: false,
    wifiSignal: 3,
    ringer: 'normal',
    dnd: false,
    brightness: 55,
    autoBrightness: false,
    screenTimeout: 30,
    autoRotate: true,
    torch: false,
    wifi: true,
    bluetooth: false,
    mobileData: true,
    hotspot: false,
    media: { title: 'Midnight Drive', artist: 'Demo Artist', app: 'Music', playing: true },
    screenOn: false,
    locked: true,
    storageFree: 31_400_000_000,
    storageTotal: 64_000_000_000,
    memoryFree: 2_600_000_000,
    memoryTotal: 6_000_000_000,
    temperature: 29.4,
    uptimeMs: 3 * 86_400_000,
  };
  let notes = [
    { key: 'd1', app: 'Telegram', title: 'Emma Carter', text: 'Are we still on for tonight?', at: now - 4 * 60_000, canReply: true, canDismiss: true },
    { key: 'd2', app: 'Gmail', title: 'Your invoice is ready', text: 'Invoice 1042 for December', at: now - 38 * 60_000, canDismiss: true },
    { key: 'd3', app: 'Calendar', title: 'Dentist', text: 'Tomorrow at 10:30', at: now - 95 * 60_000, canDismiss: true },
  ];
  const prefs = new Map<string, unknown>();
  const commands = new Map<string, CommandRow>();
  const isPairing = (id: string) => id === cfg.pairingId;
  const isGateway = (id: string) => id === cfg.gatewayDeviceId;

  const call = (peer: string, state: CallState, minutesAgo: number, durationS: number | null, seen = true): CallRow => {
    const { norm, tail } = normalizePhone(peer);
    return {
      id: randomUUID(),
      threadId: tail || norm || peer,
      peer,
      peerName: contactName(peer),
      state,
      startedAt: now - minutesAgo * 60_000,
      durationS,
      seen,
      simSlotIndex: /^\+(1|44)/.test(peer) ? 0 : 1,
    };
  };
  const calls: CallRow[] = [
    call('+14155550132', 'missed', 9, null, false),
    call('+905325551010', 'answered', 64, 312),
    call('+971555012034', 'outgoing', 190, 95),
    call('+442071838750', 'declined', 1_510, null),
    call('+16175550145', 'missed', 1_720, null),
    call('+12125550184', 'answered', 2_980, 1_204),
  ];

  const demoResult = (kind: CommandRow['kind']): string | null =>
    kind === 'ussd'
      ? 'Your balance is 124,500 Rials. Valid until 30 days from now. (Demo)'
      : kind === 'sync_contacts'
        ? 'Synced 12 contacts'
        : kind === 'notifications'
          ? JSON.stringify(notes)
          : kind === 'get_clipboard'
            ? 'https://example.com/shared-from-the-phone'
            : kind === 'locate'
              ? JSON.stringify({ lat: 51.5074, lng: -0.1278, accuracy: 18, at: Date.now() })
              : kind === 'apps'
                ? JSON.stringify(
                    ['Calendar', 'Camera', 'Clock', 'Gallery', 'Gmail', 'Maps', 'Settings', 'Telegram'].map((name) => ({
                      id: `demo.${name.toLowerCase()}`,
                      name,
                    }))
                  )
                : null;

  /** The sample phone does what it is told, so the controls can be tried out. */
  const apply = (kind: CommandRow['kind'], args: Record<string, unknown>) => {
    const slot = kind === 'set' ? /^networkMode([01])$/.exec(String(args.key))?.[1] : undefined;
    if (slot) modes[Number(slot)] = String(args.value);
    else if (kind === 'set') controls[String(args.key)] = args.value;
    if (kind === 'set' && args.key === 'hotspot' && args.value) controls.wifi = false;
    const media = controls.media as Record<string, unknown>;
    if (kind === 'media' && args.action === 'play_pause') controls.media = { ...media, playing: !media.playing };
    if (kind === 'media' && args.action !== 'play_pause') {
      controls.media = { ...media, playing: true, title: media.title === 'Midnight Drive' ? 'Paper Planes' : 'Midnight Drive' };
    }
    if (kind === 'wake') controls.screenOn = true;
    if (kind === 'dnd_for') Object.assign(controls, { dnd: true, dndUntil: Date.now() + Number(args.minutes) * 60_000 });
    if (kind === 'set' && args.key === 'dnd') delete controls.dndUntil;
    if (kind === 'lock') Object.assign(controls, { screenOn: false, locked: true });
    if (kind === 'notifications_clear') notes = [];
    if (kind === 'notification_dismiss' || kind === 'notification_reply') notes = notes.filter((n) => n.key !== args.key);
  };

  const need = (): PhoneRepo => {
    if (!real) throw new Error('DATABASE_URL is not configured. Real phone data needs a Postgres database.');
    return real;
  };

  return {
    async savePhoneStatus(id, status) {
      if (!isGateway(id)) await need().savePhoneStatus(id, status);
    },
    async getPhoneStatus(id) {
      if (!isGateway(id)) return need().getPhoneStatus(id);
      return {
        status: {
          model: 'Galaxy Note8',
          appVersion: 'Demo',
          android: '9',
          battery: 78,
          charging: false,
          network: 'LTE',
          ringer: controls.ringer,
          controls: { ...controls },
          sims: [
            { slot: 0, name: 'SIM 1', carrier: 'Demo Mobile', signal: 4, mode: modes[0], type: networkOf(modes[0]) },
            { slot: 1, name: 'SIM 2', carrier: 'Demo Telecom', signal: 3, mode: modes[1], type: networkOf(modes[1]) },
          ],
          can: {
            calls: true,
            decline: true,
            ussd: true,
            ring: true,
            dial: true,
            settings: true,
            dnd: true,
            notifications: true,
            location: true,
            lock: true,
            answer: true,
            vibrate: true,
            clock: true,
            hotspot: true,
            mobileData: true,
            networkMode: true,
          },
        },
        statusAgeMs: 20_000,
        idleMs: 0,
      };
    },
    async claimBatteryAlert(id, level) {
      return isGateway(id) ? false : need().claimBatteryAlert(id, level);
    },
    async clearBatteryAlert(id) {
      if (!isGateway(id)) await need().clearBatteryAlert(id);
    },
    async touchGatewayPoll(id) {
      return isGateway(id) ? { previousIdleMs: 0, active: false, live: false } : need().touchGatewayPoll(id);
    },
    async upsertCall(input) {
      return isPairing(input.pairingId) ? { changed: false, created: false } : need().upsertCall(input);
    },
    async listCalls(pairingId, limit, before) {
      if (!isPairing(pairingId)) return need().listCalls(pairingId, limit, before);
      return calls.filter((c) => !before || c.startedAt < before).slice(0, limit);
    },
    async countMissedCalls(pairingId) {
      if (!isPairing(pairingId)) return need().countMissedCalls(pairingId);
      return calls.filter((c) => c.state === 'missed' && !c.seen).length;
    },
    async markCallsSeen(pairingId) {
      if (!isPairing(pairingId)) return need().markCallsSeen(pairingId);
      calls.forEach((c) => (c.seen = true));
    },
    async listActiveDeviceIds(id) {
      return isGateway(id) ? [] : need().listActiveDeviceIds(id);
    },
    async createCommand(input) {
      if (!isPairing(input.pairingId)) return need().createCommand(input);
      const id = randomUUID();
      apply(input.kind, input.args);
      commands.set(id, {
        id,
        kind: input.kind,
        args: input.args,
        status: 'done',
        result: demoResult(input.kind),
        createdAt: Date.now(),
      });
      return id;
    },
    async getCommand(pairingId, id) {
      return isPairing(pairingId) ? commands.get(id) ?? null : need().getCommand(pairingId, id);
    },
    async claimCommands(id) {
      return isGateway(id) ? [] : need().claimCommands(id);
    },
    async finishCommand(gatewayDeviceId, id, ok, result) {
      if (!isGateway(gatewayDeviceId)) await need().finishCommand(gatewayDeviceId, id, ok, result);
    },
    async setThreadMuted(pairingId, threadId, on) {
      if (!isPairing(pairingId)) return need().setThreadMuted(pairingId, threadId, on);
      if (on) muted.add(threadId);
      else muted.delete(threadId);
    },
    async listMutedThreads(pairingId) {
      return isPairing(pairingId) ? [...muted] : need().listMutedThreads(pairingId);
    },
    async isThreadMuted(pairingId, threadId) {
      return isPairing(pairingId) ? muted.has(threadId) : need().isThreadMuted(pairingId, threadId);
    },
    async keepLive(id) {
      if (!isGateway(id)) await need().keepLive(id);
    },
    async setThreadPinned(pairingId, threadId, on) {
      if (!isPairing(pairingId)) return need().setThreadPinned(pairingId, threadId, on);
      if (on) pinned.add(threadId);
      else pinned.delete(threadId);
    },
    async listPinnedThreads(pairingId) {
      return isPairing(pairingId) ? [...pinned] : need().listPinnedThreads(pairingId);
    },
    async scheduleMessage(input) {
      if (!isPairing(input.pairingId)) return need().scheduleMessage(input);
      const { norm, tail } = normalizePhone(input.peer);
      scheduled = [
        ...scheduled.filter((s) => s.id !== input.id),
        { id: input.id, threadId: tail || norm || input.peer, peer: input.peer, peerName: contactName(input.peer), body: input.body, simSlotIndex: input.simSlotIndex, sendAt: input.sendAt },
      ].sort((a, b) => a.sendAt - b.sendAt);
    },
    async listScheduled(pairingId) {
      if (!isPairing(pairingId)) return need().listScheduled(pairingId);
      scheduled = scheduled.filter((s) => s.sendAt > Date.now());
      return scheduled;
    },
    async cancelScheduled(pairingId, id) {
      if (!isPairing(pairingId)) return need().cancelScheduled(pairingId, id);
      const before = scheduled.length;
      scheduled = scheduled.filter((s) => s.id !== id);
      return scheduled.length < before;
    },
    async listDueMessages(id) {
      return isGateway(id) ? [] : need().listDueMessages(id);
    },
    async getAutoReply(pairingId) {
      return isPairing(pairingId) ? autoReply : need().getAutoReply(pairingId);
    },
    async setAutoReply(pairingId, settings) {
      if (!isPairing(pairingId)) return need().setAutoReply(pairingId, settings);
      autoReply = settings;
    },
    async claimAutoReply(pairingId, threadId) {
      return isPairing(pairingId) ? false : need().claimAutoReply(pairingId, threadId);
    },
    async listPushTargets(pairingId) {
      if (!isPairing(pairingId)) return need().listPushTargets(pairingId);
      return pushSubscriptions().map((s) => ({ ...s, origin: null, prefs: prefs.get(s.deviceId) ?? null }));
    },
    async setPushOrigin(pairingId, deviceId, origin) {
      if (!isPairing(pairingId)) await need().setPushOrigin(pairingId, deviceId, origin);
    },
    async getPushState(pairingId, deviceId) {
      if (!isPairing(pairingId)) return need().getPushState(pairingId, deviceId);
      return {
        prefs: prefs.get(deviceId) ?? null,
        subscribed: pushSubscriptions().some((s) => s.deviceId === deviceId),
        lastOkAt: null,
        lastError: null,
        lastErrorAt: null,
      };
    },
    async setPushPrefs(pairingId, deviceId, value) {
      if (!isPairing(pairingId)) return need().setPushPrefs(pairingId, deviceId, value);
      prefs.set(deviceId, value);
    },
    async recordPushResult(pairingId, deviceId, error) {
      if (!isPairing(pairingId)) await need().recordPushResult(pairingId, deviceId, error);
    },
    async rotatePushSubscription(oldEndpoint, subscription) {
      return real ? real.rotatePushSubscription(oldEndpoint, subscription) : false;
    },
    async countPairFailures(ip) {
      return real ? real.countPairFailures(ip) : { fromIp: 0, total: 0 };
    },
    async recordPairFailure(ip) {
      if (real) await real.recordPairFailure(ip);
    },
    async hasSimilarInbound(pairingId, peer, body, ts) {
      return isPairing(pairingId) ? false : need().hasSimilarInbound(pairingId, peer, body, ts);
    },
    async getNotifyPlan(pairingId) {
      return isPairing(pairingId) ? notifyPlan : need().getNotifyPlan(pairingId);
    },
    async setNotifyPlan(pairingId, plan) {
      if (!isPairing(pairingId)) return need().setNotifyPlan(pairingId, plan);
      notifyPlan = plan;
    },
    async openNotifyJob(job) {
      return isPairing(job.pairingId) ? null : need().openNotifyJob(job);
    },
    async nextNotifyStep(pairingId, key, step) {
      return isPairing(pairingId) ? null : need().nextNotifyStep(pairingId, key, step);
    },
    async waitForNotifyJob(pairingId, key, step) {
      if (!isPairing(pairingId)) await need().waitForNotifyJob(pairingId, key, step);
    },
    async finishNotifyJob(pairingId, key) {
      if (!isPairing(pairingId)) await need().finishNotifyJob(pairingId, key);
    },
    async confirmNotifyReceipt(token) {
      if (real) await real.confirmNotifyReceipt(token);
    },
    async reportNotifyJob(pairingId, key, shown) {
      return isPairing(pairingId) ? null : need().reportNotifyJob(pairingId, key, shown);
    },
    async dueNotifyJobs(id) {
      return isGateway(id) ? { due: [], plan: notifyPlan, waiting: false } : need().dueNotifyJobs(id);
    },
  };
}
