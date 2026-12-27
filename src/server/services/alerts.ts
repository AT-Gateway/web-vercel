import type { AppConfig } from '../config';
import type { createRepo } from '../db/repo';
import { telegramSend, type TelegramSendOptions } from './telegram';
import { getTelegramRecipientsForPairing } from '../telegram/recipients';

type Deps = {
  repo: ReturnType<typeof createRepo>;
  cfg: AppConfig;
  log?: { warn: (o: any, m?: string) => void };
};

/** Sends one message to every linked Telegram chat. A chat that fails doesn't stop the others. True when one got it. */
export async function telegramAlert(deps: Deps, pairingId: string, text: string, opts?: TelegramSendOptions): Promise<boolean> {
  try {
    const { recipients } = await getTelegramRecipientsForPairing(deps.cfg, deps.repo, pairingId);
    const results = await Promise.allSettled(recipients.map((c) => telegramSend(c, text, opts)));
    for (const r of results) {
      if (r.status === 'rejected') deps.log?.warn({ err: r.reason }, 'Telegram alert failed');
    }
    return results.some((r) => r.status === 'fulfilled');
  } catch (err) {
    deps.log?.warn({ err }, 'Failed to send Telegram notifications');
    return false;
  }
}
