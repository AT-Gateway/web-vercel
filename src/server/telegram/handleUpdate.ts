import { createHash, randomUUID } from 'node:crypto';
import type { AppConfig } from '../config';
import type { createRepo, PairingRow, TelegramChatSubscription } from '../db/repo';
import type { SseHub } from '../realtime/sseHub';
import {
  parseTelegramText,
  telegramAnswerCallback,
  telegramHelpText,
  telegramSend,
} from '../services/telegram';
import { showNumber } from '../../lib/phoneNumber';
import { simsIn, simToUse } from '../services/sendingSim';

/** Guessing a link code must be slow. */
const MAX_WRONG_CODES = 5;

/**
 * The SIM used for sending. There is no automatic selection: chats that never
 * picked one send from SIM 1.
 */
function sendingSim(simSlotIndex: number | null | undefined): 0 | 1 {
  return simSlotIndex === 1 ? 1 : 0;
}

function fmtSim(simSlotIndex: number | null | undefined) {
  return sendingSim(simSlotIndex) === 1 ? 'SIM 2' : 'SIM 1';
}

function simKeyboard(current: 0 | 1) {
  return {
    inline_keyboard: [
      [
        { text: `${current === 0 ? '✅ ' : ''}SIM 1`, callback_data: 'tg:sim:0' },
        { text: `${current === 1 ? '✅ ' : ''}SIM 2`, callback_data: 'tg:sim:1' },
      ],
    ],
  };
}

function looksLikePhone(q: string) {
  const s = q.trim();
  return /^[+0-9][0-9+()\-\s]{5,}$/.test(s);
}

function chatDisplayName(msgOrCb: any) {
  const from = msgOrCb?.from ?? msgOrCb?.message?.from ?? {};
  return {
    username: from?.username ? String(from.username) : null,
    firstName: from?.first_name ? String(from.first_name) : null,
    lastName: from?.last_name ? String(from.last_name) : null,
  };
}

function mainKeyboard(isEnabled = true) {
  return {
    inline_keyboard: [
      [
        { text: '🕘 Recent chats', callback_data: 'tg:recent' },
        { text: '📊 Status', callback_data: 'tg:status' },
      ],
      [
        isEnabled
          ? { text: '⏸ Pause alerts', callback_data: 'tg:pause' }
          : { text: '▶️ Resume alerts', callback_data: 'tg:resume' },
      ],
    ],
  };
}

function cleanLinkCode(code: string) {
  return String(code ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

/**
 * The id of the text a Telegram message becomes. Telegram delivers an update again when the
 * answer took too long; the same message must not become a second SMS.
 */
export function smsIdFor(chatId: string, telegramMessageId: unknown): string {
  if (typeof telegramMessageId !== 'number') return randomUUID();
  const h = createHash('sha256').update(`telegram:${chatId}:${telegramMessageId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** What a message answers (Telegram's own "Reply"): the SMS of an alert, something without a number, or nothing. */
export function answeredAlert(msg: any): { smsId: string } | 'unclear' | null {
  const to = msg?.reply_to_message;
  if (!to?.from?.is_bot) return null;
  const rows = to.reply_markup?.inline_keyboard;
  for (const button of Array.isArray(rows) ? rows.flat() : []) {
    const m = String(button?.callback_data ?? '').match(/^r:([0-9a-f-]{16,}):(?:keep|0|1)$/i);
    if (m) return { smsId: m[1] };
  }
  // The bot's own "Reply mode ready" and "Queued" are about the chat that is open anyway.
  return /^(↩️|✅)/.test(String(to.text ?? '')) ? null : 'unclear';
}

async function activePairingFor(
  repo: ReturnType<typeof createRepo>,
  gatewayDeviceId: string,
  primarySubscription: TelegramChatSubscription | null
): Promise<PairingRow | null> {
  if (primarySubscription?.pairingId) {
    const pairing = await repo.getPairingById(primarySubscription.pairingId);
    if (pairing) return pairing;
  }
  return repo.getLatestPairingForGateway(gatewayDeviceId);
}

async function sendStatus(
  botToken: string,
  chatId: string,
  cfg: AppConfig,
  repo: ReturnType<typeof createRepo>,
  session: any,
  linked: TelegramChatSubscription[],
  gatewayDeviceId: string
) {
  const primary = linked.find((s) => s.enabled) ?? linked[0] ?? null;
  const pairing = await activePairingFor(repo, gatewayDeviceId, primary);
  const settings = pairing ? await repo.getTelegramPairingSettings(pairing.id) : null;
  const enabledChats = linked.filter((s) => s.enabled).length;

  await telegramSend(
    { botToken, chatId },
    [
      '📊 Telegram bot status',
      '',
      `Server bot: ${cfg.telegram.enabled ? 'Enabled' : 'Disabled'}`,
      `Mode: ${cfg.telegram.mode}`,
      `Connected chat: ${primary ? (primary.enabled ? 'Active' : 'Paused') : 'Not linked'}`,
      `App alerts: ${settings?.alertsEnabled === false ? 'Inactive' : 'Active'}`,
      `Linked chats: ${linked.length} (${enabledChats} active)`,
      `Gateway: ${gatewayDeviceId}`,
      `Pairing: ${pairing?.id ?? '-'}`,
      `Sending SIM: ${fmtSim(session.defaultSimSlotIndex)}`,
      `Active peer: ${session.lastPeer ?? '-'}`,
    ].join('\n'),
    { replyMarkup: mainKeyboard(primary?.enabled ?? true) }
  );
}

async function sendRecent(
  botToken: string,
  chatId: string,
  repo: ReturnType<typeof createRepo>,
  gatewayDeviceId: string,
  primary: TelegramChatSubscription | null,
  limit = 10
) {
  const pairing = await activePairingFor(repo, gatewayDeviceId, primary);
  if (!pairing) {
    await telegramSend(
      { botToken, chatId },
      `No pairing found yet for gateway ${gatewayDeviceId}. Pair the web app first or send an SMS to create history.`
    );
    return;
  }

  const convs = await repo.listConversations(pairing.id, limit);
  if (convs.length === 0) {
    await telegramSend({ botToken, chatId }, 'No conversations yet.');
    return;
  }

  const lines = convs.map((c, i) => {
    const title = c.peerName ? `${c.peerName} (${showNumber(c.peer)})` : showNumber(c.peer);
    const preview = c.lastBodyIsEncrypted ? '🔒 Encrypted' : c.lastPreview;
    return `${i + 1}) ${title}\n   Thread: ${c.threadId}\n   ${preview}`;
  });

  await telegramSend(
    { botToken, chatId },
    ['🕘 Recent chats', '', ...lines, '', 'Open one with: /open <threadId>'].join('\n')
  );
}

/**
 * Shared Telegram update handler.
 * Works for both webhook updates and polling (getUpdates).
 */
export async function handleTelegramUpdate(
  update: any,
  cfg: AppConfig,
  repo: ReturnType<typeof createRepo>,
  hub: SseHub
) {
  if (!cfg.telegram.enabled || !cfg.telegram.botToken) return;

  const botToken = cfg.telegram.botToken;

  // An edited message was sent already: it isn't a second SMS.
  const msg = update?.message;
  const cb = update?.callback_query;

  const chatIdRaw = cb?.message?.chat?.id ?? msg?.chat?.id;
  const chatId = chatIdRaw !== undefined && chatIdRaw !== null ? String(chatIdRaw) : '';
  if (!chatId) return;

  const allowListEnabled = cfg.telegram.allowedChatIds.length > 0;
  const isAllowed = !allowListEnabled || cfg.telegram.allowedChatIds.includes(chatId);

  // If user is not allowed, STILL ACK callback query to stop Telegram's loading spinner.
  if (!isAllowed) {
    if (cb?.id) {
      try {
        await telegramAnswerCallback(botToken, String(cb.id), 'This chat is not allowed.');
      } catch {
        // ignore
      }
    }
    return;
  }

  const linked = await repo.listTelegramSubscriptionsForChat(chatId);
  const session = await repo.getTelegramSession(chatId);
  const primary =
    linked.find((s) => s.enabled && s.gatewayDeviceId === session.gatewayDeviceId) ??
    linked.find((s) => s.enabled) ??
    linked[0] ??
    null;
  const isOwner = cfg.telegram.allowedChatIds.includes(chatId);
  /** A chat only ever reaches the gateways it was linked to. */
  const mayUse = (id: string) => isOwner || linked.some((s) => s.gatewayDeviceId === id);
  let gatewayDeviceId =
    (session.gatewayDeviceId && mayUse(session.gatewayDeviceId) ? session.gatewayDeviceId : null) ||
    primary?.gatewayDeviceId ||
    cfg.defaultGatewayDeviceId;

  async function send(textOut: string, opts?: { replyMarkup?: any }) {
    await telegramSend({ botToken, chatId }, textOut, opts);
  }

  async function requireLinkedOrLegacy() {
    if (primary || cfg.telegram.allowedChatIds.includes(chatId)) return true;
    await send(telegramHelpText(false));
    return false;
  }

  /** Makes the sender of that SMS the one who is written to. Null when it is gone or isn't this chat's to see. */
  async function openAlert(smsId: string) {
    const meta = await repo.getMessageMeta(smsId);
    if (!meta || !mayUse(meta.gatewayDeviceId)) return null;
    const { norm, tail } = repo.normalizePhone(meta.peer);
    session.gatewayDeviceId = meta.gatewayDeviceId;
    session.lastPeer = meta.peer;
    session.lastThreadId = tail || norm || meta.peer;
    return meta;
  }

  // ---------------- callback query ----------------
  if (cb) {
    const cbId = String(cb.id ?? '');
    const data = String(cb.data ?? '').trim();

    if (data === 'tg:status') {
      await telegramAnswerCallback(botToken, cbId).catch(() => {});
      if (await requireLinkedOrLegacy()) await sendStatus(botToken, chatId, cfg, repo, session, linked, gatewayDeviceId);
      return;
    }

    if (data === 'tg:sim:0' || data === 'tg:sim:1') {
      const slot = data.endsWith(':1') ? 1 : 0;
      session.defaultSimSlotIndex = slot;
      await repo.setTelegramSession(session);
      await telegramAnswerCallback(botToken, cbId, `Sending from ${fmtSim(slot)}`).catch(() => {});
      await send(`✅ New SMS will be sent from ${fmtSim(slot)}.`, { replyMarkup: simKeyboard(slot) });
      return;
    }

    if (data === 'tg:recent') {
      await telegramAnswerCallback(botToken, cbId).catch(() => {});
      if (await requireLinkedOrLegacy()) await sendRecent(botToken, chatId, repo, gatewayDeviceId, primary, 10);
      return;
    }

    if (data === 'tg:pause' || data.startsWith('tg:pause:')) {
      await telegramAnswerCallback(botToken, cbId, 'Alerts paused').catch(() => {});
      const pairingId = data.split(':')[2] || primary?.pairingId;
      if (pairingId && primary) {
        await repo.setTelegramSubscriptionEnabled(pairingId, chatId, false);
        await send('⏸ Telegram alerts paused for this chat.', { replyMarkup: mainKeyboard(false) });
      } else if (pairingId) {
        await repo.setTelegramPairingSettings(pairingId, false);
        await send('⏸ Telegram alerts paused for this pairing from the app-level setting.', { replyMarkup: mainKeyboard(false) });
      } else {
        await send('No linked pairing found. Use the app to generate a Telegram link code.');
      }
      return;
    }

    if (data === 'tg:resume') {
      await telegramAnswerCallback(botToken, cbId, 'Alerts resumed').catch(() => {});
      if (primary) {
        await repo.setTelegramSubscriptionEnabled(primary.pairingId, chatId, true);
        await send('▶️ Telegram alerts resumed for this chat.', { replyMarkup: mainKeyboard(true) });
      } else {
        await send('No linked pairing found. Use /link CODE first.');
      }
      return;
    }

    // r:<messageId>:<keep|0|1>
    const m = data.match(/^r:([0-9a-f\-]{16,}):(keep|0|1)$/i);
    if (m) {
      const messageId = m[1];
      const sim = m[2];

      // ACK quickly with a hint.
      await telegramAnswerCallback(botToken, cbId, 'Reply mode set').catch(() => {});

      const meta = await openAlert(messageId);
      if (!meta) {
        await send('⚠️ Could not find that message.');
        return;
      }

      // "keep" comes from alerts sent before explicit SIM buttons; it uses the chat's sending SIM.
      if (sim === '0' || sim === '1') session.defaultSimSlotIndex = Number(sim);
      session.defaultSimSlotIndex = simToUse(session.defaultSimSlotIndex, await simsIn(repo, meta.gatewayDeviceId));
      await repo.setTelegramSession(session);

      const peerName = await repo.lookupContactName(meta.gatewayDeviceId, meta.peer);
      const title = peerName ? `${peerName} (${showNumber(meta.peer)})` : showNumber(meta.peer);
      const simLabel = fmtSim(session.defaultSimSlotIndex);

      await send(`↩️ Reply mode ready\n\nGateway: ${meta.gatewayDeviceId}\nSIM: ${simLabel}\nTo: ${title}\n\nNow just type your message.`);
      return;
    }

    // Unknown callback: acknowledge to avoid Telegram retries + spinner.
    await telegramAnswerCallback(botToken, cbId).catch(() => {});
    return;
  }

  // ---------------- message ----------------
  const text = String(msg?.text ?? '').trim();
  const cmd = parseTelegramText(text);

  try {
    if (cmd.kind === 'link') {
      const code = cleanLinkCode(cmd.code);
      const guesser = `telegram:${chatId}`;
      if ((await repo.countPairFailures(guesser)).fromIp >= MAX_WRONG_CODES) {
        await send('⏱ Too many wrong codes. Wait 10 minutes and try again.');
        return;
      }
      const link = await repo.consumeTelegramLinkCode(code);
      if (link.ok === false) {
        await repo.recordPairFailure(guesser);
        const reason = link.reason;
        await send(
          reason === 'expired'
            ? '⏱ That link code expired. Generate a fresh code in the web app.'
            : '❌ Invalid link code. Open the web app → Settings → Telegram Bot → Generate link code.'
        );
        return;
      }

      const pairing = await repo.getPairingById(link.pairingId);
      if (!pairing) {
        await send('⚠️ Pairing not found. Generate a new link code from the web app.');
        return;
      }

      const chat = msg?.chat ?? {};
      const name = chatDisplayName(msg);
      await repo.upsertTelegramSubscription({
        pairingId: pairing.id,
        chatId,
        chatType: chat?.type ? String(chat.type) : null,
        username: name.username,
        firstName: name.firstName,
        lastName: name.lastName,
        enabled: true,
      });

      session.gatewayDeviceId = pairing.gatewayDeviceId;
      await repo.setTelegramSession(session);

      await send(
        [
          '✅ Telegram connected',
          '',
          `Gateway: ${pairing.gatewayDeviceId}`,
          'Alerts: Active',
          '',
          'You can now receive new SMS messages here and reply directly from Telegram.',
        ].join('\n'),
        { replyMarkup: mainKeyboard(true) }
      );
      return;
    }

    if (cmd.kind === 'help') {
      await send(telegramHelpText(Boolean(primary || cfg.telegram.allowedChatIds.includes(chatId))), {
        replyMarkup: primary ? mainKeyboard(primary.enabled) : undefined,
      });
      return;
    }

    if (!(await requireLinkedOrLegacy())) return;

    if (cmd.kind === 'status' || cmd.kind === 'who') {
      await sendStatus(botToken, chatId, cfg, repo, session, linked, gatewayDeviceId);
      return;
    }

    if (cmd.kind === 'pause') {
      if (!primary) {
        await send('This chat is using a legacy TELEGRAM_CHAT_ID env setup. Pause it from the app Telegram setting.');
        return;
      }
      await repo.setTelegramSubscriptionEnabled(primary.pairingId, chatId, false);
      await send('⏸ Telegram alerts paused for this chat. Use /resume to turn them back on.', {
        replyMarkup: mainKeyboard(false),
      });
      return;
    }

    if (cmd.kind === 'resume') {
      if (!primary) {
        await send('This chat is using a legacy TELEGRAM_CHAT_ID env setup. Resume it from the app Telegram setting.');
        return;
      }
      await repo.setTelegramSubscriptionEnabled(primary.pairingId, chatId, true);
      await send('▶️ Telegram alerts resumed for this chat.', { replyMarkup: mainKeyboard(true) });
      return;
    }

    if (cmd.kind === 'unlink') {
      if (!primary) {
        await send('No linked Telegram chat found.');
        return;
      }
      await repo.deleteTelegramSubscription(primary.pairingId, chatId);
      await send('🧹 This Telegram chat has been disconnected. Generate a new link code in the web app to connect again.');
      return;
    }

    if (cmd.kind === 'gateways') {
      const gs = (await repo.listGatewayDevices(25)).filter((g) => mayUse(g.id));
      if (gs.length === 0) {
        await send('No gateways found yet. Start the Android app once so it registers.');
        return;
      }
      const lines = gs.map((g, i) => {
        const age = g.lastSeenAt ? new Date(g.lastSeenAt).toLocaleString() : 'never';
        const mark = g.id === gatewayDeviceId ? ' ✅' : '';
        return `${i + 1}) ${g.id}${mark}\n   Last seen: ${age}`;
      });
      await send(['📱 Gateways', '', ...lines, '', 'Use one with: /use <gatewayId>'].join('\n'));
      return;
    }

    if (cmd.kind === 'use_gateway') {
      if (!mayUse(cmd.gatewayDeviceId)) {
        await send('This chat isn’t linked to that gateway. Use /gateways to see yours.');
        return;
      }
      session.gatewayDeviceId = cmd.gatewayDeviceId;
      await repo.setTelegramSession(session);
      await send(`✅ Gateway set to: ${cmd.gatewayDeviceId}`);
      return;
    }

    if (cmd.kind === 'set_sim') {
      session.defaultSimSlotIndex = cmd.simSlotIndex;
      await repo.setTelegramSession(session);
      await send(`✅ New SMS will be sent from ${fmtSim(cmd.simSlotIndex)}.`, {
        replyMarkup: simKeyboard(cmd.simSlotIndex),
      });
      return;
    }

    if (cmd.kind === 'sim_menu') {
      const current = sendingSim(session.defaultSimSlotIndex);
      await send(`📶 Choose the SIM for sending SMS.\n\nCurrent: ${fmtSim(current)}`, {
        replyMarkup: simKeyboard(current),
      });
      return;
    }

    if (cmd.kind === 'recent') {
      await sendRecent(botToken, chatId, repo, gatewayDeviceId, primary, cmd.limit);
      return;
    }

    if (cmd.kind === 'open') {
      const pairing = await activePairingFor(repo, gatewayDeviceId, primary);
      if (!pairing) {
        await send(`No pairing found yet for gateway ${gatewayDeviceId}.`);
        return;
      }
      const resolved = await repo.resolvePeerByThreadId(pairing.id, cmd.threadId);
      if (!resolved) {
        await send('Thread not found. Use /recent to see valid threadIds.');
        return;
      }
      session.lastPeer = resolved.peer;
      session.lastThreadId = cmd.threadId;
      await repo.setTelegramSession(session);
      const title = resolved.peerName ? `${resolved.peerName} (${showNumber(resolved.peer)})` : showNumber(resolved.peer);
      await send(`✅ Active chat set\n\nTo: ${title}\nNow just type your message.`);
      return;
    }

    if (cmd.kind === 'sms') {
      let toNumber = cmd.numberOrQuery;
      let toName: string | null = null;

      // Allow sending by contact search (name) too.
      if (!looksLikePhone(toNumber)) {
        const matches = await repo.searchContacts(gatewayDeviceId, toNumber, 6);
        if (matches.length === 0) {
          await send(`No contact match for “${toNumber}”. Use a phone number: /sms +98912... hi`);
          return;
        }
        if (matches.length > 1) {
          const lines = matches.map((c) => `• ${c.displayName} — ${showNumber(c.rawNumber ?? c.norm)}`);
          await send(['Multiple matches:', ...lines, '', 'Use a full number with /sms.'].join('\n'));
          return;
        }
        const c = matches[0];
        toName = c.displayName;
        toNumber = c.rawNumber ?? c.norm;
      } else {
        toName = await repo.lookupContactName(gatewayDeviceId, toNumber);
      }

      // Ensure we have a pairing to attach the outbox to.
      const pairing = await activePairingFor(repo, gatewayDeviceId, primary);
      let pairingId = pairing?.id ?? null;
      if (!pairingId) {
        pairingId = randomUUID();
        await repo.createPairing({ pairingId, gatewayDeviceId, gatewayPubSpkiB64: 'AA==' });
      }

      if (await repo.isThreadBlocked(pairingId, toNumber)) {
        await send('Blocked chat. Unblock it in the web app before sending.');
        return;
      }

      const sims = await simsIn(repo, gatewayDeviceId);
      // Named in the command, it is meant: never another number instead.
      if (cmd.simSlotIndex !== null && sims.length > 0 && !sims.includes(cmd.simSlotIndex)) {
        await send(`⚠️ ${fmtSim(cmd.simSlotIndex)} isn’t in the phone. Use /sms to send from ${fmtSim(sims[0])}.`);
        return;
      }
      const simSlotIndex = cmd.simSlotIndex ?? simToUse(session.defaultSimSlotIndex, sims);
      const { norm, tail } = repo.normalizePhone(toNumber);

      const id = smsIdFor(chatId, msg?.message_id);
      const { inserted } = await repo.enqueueOutboundMessage({
        id,
        pairingId,
        gatewayDeviceId,
        peer: toNumber,
        peerNorm: norm || null,
        peerTail: tail || null,
        body: cmd.body,
        bodyIsEncrypted: false,
        ts: Date.now(),
        createdBy: 'telegram',
        simSlotIndex,
        subscriptionId: null,
      });

      if (!inserted) return;

      hub.emit(pairingId, 'message', {
        id,
        peer: toNumber,
        threadId: tail || norm || toNumber,
        direction: 'out',
        ts: Date.now(),
        status: 'queued',
      });

      // Replying implies the conversation has been read.
      await repo.markThreadRead(pairingId, tail || norm || toNumber);

      const who = toName ? `${toName} (${showNumber(toNumber)})` : showNumber(toNumber);
      await send(`✅ Queued SMS\n\nGateway: ${gatewayDeviceId}\nSIM: ${fmtSim(simSlotIndex)}\nTo: ${who}`);
      return;
    }

    if (cmd.kind === 'reply_text') {
      const answered = answeredAlert(msg);
      if (answered === 'unclear' || (answered && !(await openAlert(answered.smsId)))) {
        await send('⚠️ I can’t tell which number that message belongs to, so nothing was sent. Use “Reply” under an SMS, or /sms <number> <message>.');
        return;
      }
      if (answered) {
        await repo.setTelegramSession(session);
        gatewayDeviceId = session.gatewayDeviceId || gatewayDeviceId;
      }

      if (!session.lastPeer) {
        await send('No active chat. Tap “Reply” under an inbound SMS or use /recent and /open.');
        return;
      }

      const pairing = await activePairingFor(repo, gatewayDeviceId, primary);
      let pairingId = pairing?.id ?? null;
      if (!pairingId) {
        pairingId = randomUUID();
        await repo.createPairing({ pairingId, gatewayDeviceId, gatewayPubSpkiB64: 'AA==' });
      }

      if (await repo.isThreadBlocked(pairingId, session.lastPeer)) {
        await send('Blocked chat. Unblock it in the web app before sending.');
        return;
      }

      const { norm, tail } = repo.normalizePhone(session.lastPeer);
      const id = smsIdFor(chatId, msg?.message_id);
      const simSlotIndex = simToUse(session.defaultSimSlotIndex, await simsIn(repo, gatewayDeviceId));

      const { inserted } = await repo.enqueueOutboundMessage({
        id,
        pairingId,
        gatewayDeviceId,
        peer: session.lastPeer,
        peerNorm: norm || null,
        peerTail: tail || null,
        body: cmd.body,
        bodyIsEncrypted: false,
        ts: Date.now(),
        createdBy: 'telegram',
        simSlotIndex,
        subscriptionId: null,
      });

      if (!inserted) return;

      hub.emit(pairingId, 'message', {
        id,
        peer: session.lastPeer,
        threadId: tail || norm || session.lastPeer,
        direction: 'out',
        ts: Date.now(),
        status: 'queued',
      });

      await repo.markThreadRead(pairingId, tail || norm || session.lastPeer);

      const name = await repo.lookupContactName(gatewayDeviceId, session.lastPeer).catch(() => null);
      await send(`✅ Queued reply to ${name ?? showNumber(session.lastPeer)} · ${fmtSim(simSlotIndex)}.`);
      return;
    }

    await send(telegramHelpText(true));
  } catch (err) {
    // Don’t crash; always respond.
    try {
      await send('⚠️ Telegram bot error. Check server logs.');
    } catch {
      // ignore
    }
  }
}
