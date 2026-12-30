import { createHmac } from 'node:crypto';
import type { AppConfig } from '../config';

/**
 * The last part of the address Telegram posts to. Made from the secret and the bot's token, so
 * the secret alone (it was once shown to anyone in the demo) opens nothing.
 */
export function webhookKey(cfg: Pick<AppConfig['telegram'], 'botToken' | 'webhookSecret'>): string | null {
  if (!cfg.botToken || !cfg.webhookSecret) return null;
  return createHmac('sha256', cfg.botToken).update(cfg.webhookSecret).digest('base64url');
}
