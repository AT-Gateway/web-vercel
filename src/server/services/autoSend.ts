import { randomUUID } from 'node:crypto';
import type { createRepo } from '../db/repo';
import type { SseHub } from '../realtime/sseHub';
import { normalizeAutoReply } from '../../lib/controls';
import { simsIn, simToUse } from './sendingSim';

type Repo = ReturnType<typeof createRepo>;

type Outgoing = {
  id: string;
  pairingId: string;
  gatewayDeviceId: string;
  peer: string;
  body: string;
  simSlotIndex: 0 | 1;
  ts: number;
};

async function enqueue(repo: Repo, hub: SseHub, m: Outgoing) {
  const { norm, tail } = repo.normalizePhone(m.peer);
  const { inserted } = await repo.enqueueOutboundMessage({
    ...m,
    peerNorm: norm || null,
    peerTail: tail || null,
    bodyIsEncrypted: false,
    createdBy: 'pwa',
    subscriptionId: null,
  });
  if (inserted) {
    hub.emit(m.pairingId, 'message', {
      id: m.id,
      peer: m.peer,
      threadId: tail || norm || m.peer,
      direction: 'out',
      ts: m.ts,
      status: 'queued',
    });
  }
}

/**
 * Moves texts whose time has come to the outbox. The phone's own poll drives it, so it
 * needs no timer on the server. The message keeps its id and is added before the waiting
 * copy goes, so a crash in between can't lose it or send it twice. It also keeps its
 * planned time: the phone refuses texts that are more than a day late.
 */
export async function releaseDueMessages(repo: Repo, hub: SseHub, gatewayDeviceId: string) {
  for (const m of await repo.listDueMessages(gatewayDeviceId)) {
    if (!(await repo.isThreadBlocked(m.pairingId, m.peer))) {
      await enqueue(repo, hub, { ...m, gatewayDeviceId, ts: m.sendAt });
    }
    await repo.cancelScheduled(m.pairingId, m.id);
  }
}

/** Texts back someone whose call was missed, when that is switched on. */
export async function autoReplyToMissedCall(
  repo: Repo,
  hub: SseHub,
  call: { pairingId: string; gatewayDeviceId: string; peer: string; known: boolean }
): Promise<boolean> {
  const settings = normalizeAutoReply(await repo.getAutoReply(call.pairingId));
  if (!settings.on || (settings.contactsOnly && !call.known)) return false;
  const { norm, tail } = repo.normalizePhone(call.peer);
  // Short numbers are services, which don't read replies.
  if (call.peer.replace(/\D/g, '').length < 10) return false;
  if (!(await repo.claimAutoReply(call.pairingId, tail || norm || call.peer))) return false;
  await enqueue(repo, hub, {
    id: randomUUID(),
    pairingId: call.pairingId,
    gatewayDeviceId: call.gatewayDeviceId,
    peer: call.peer,
    body: settings.text,
    simSlotIndex: simToUse(settings.sim, await simsIn(repo, call.gatewayDeviceId)),
    ts: Date.now(),
  });
  return true;
}
