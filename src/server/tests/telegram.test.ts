/** Run with: npm test. Nothing here reaches Telegram or a database. */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { MockAgent, setGlobalDispatcher } from 'undici';
import { buildApiRuntime, type ApiRuntime } from '../app';
import { simToUse } from '../services/sendingSim';
import { answeredAlert, handleTelegramUpdate, smsIdFor } from '../telegram/handleUpdate';
import { webhookKey } from '../telegram/webhookKey';

process.env.TELEGRAM_BOT_TOKEN = 'test:token';
process.env.TELEGRAM_WEBHOOK_SECRET = 'test-secret';
process.env.TELEGRAM_MODE = 'webhook';
Object.assign(process.env, { NODE_ENV: 'production' });
delete process.env.DATABASE_URL;
delete process.env.TELEGRAM_CHAT_ID;
delete process.env.TELEGRAM_ALLOWED_CHAT_IDS;

const said: string[] = [];
const agent = new MockAgent();
agent.disableNetConnect();
setGlobalDispatcher(agent);
agent
  .get('https://api.telegram.org')
  .intercept({ path: () => true, method: 'POST' })
  .reply(200, (o) => {
    said.push(String(JSON.parse(String(o.body)).text ?? ''));
    return { ok: true, result: {} };
  })
  .persist();

let rt: ApiRuntime;
let demo: Record<string, string>;
const ME = '77';

before(async () => {
  rt = await buildApiRuntime();
  demo = { 'x-pair-token': rt.cfg.demo.pairToken };
  await rt.repo.upsertTelegramSubscription({ pairingId: rt.cfg.demo.pairingId, chatId: ME });
});
beforeEach(() => void (said.length = 0));
after(async () => {
  await rt.app.close();
  await agent.close();
  setTimeout(() => process.exit(), 50).unref();
});

const update = (u: unknown) => handleTelegramUpdate(u, rt.cfg, rt.repo, rt.hub);
let n = 1000;
const message = (text: string, more: object = {}, chat = ME) => ({ message: { message_id: ++n, chat: { id: Number(chat) }, text, ...more } });
const sentTexts = async () => (await rt.repo.listConversations(rt.cfg.demo.pairingId, 200)).length;
const thread = async (peer: string) =>
  (await rt.repo.listMessages(rt.cfg.demo.pairingId, rt.repo.normalizePhone(peer).tail, 200)).filter((m) => m.direction === 'out');

test('the demo reaches nothing of the real bot, and never the secret', async () => {
  for (const url of ['setup-webhook', 'test', 'link-code', 'settings']) {
    const r = await rt.app.inject({ method: 'POST', url: `/api/telegram/${url}`, headers: demo, payload: {} });
    assert.equal(r.statusCode, 403, url);
    assert.ok(!r.body.includes('test-secret'));
  }
  assert.equal(said.length, 0);
  assert.equal((await rt.app.inject({ url: '/api/telegram/status', headers: demo })).statusCode, 200);
});

test('the old address of the webhook is closed, the new one is open', async () => {
  const post = (key: string) => rt.app.inject({ method: 'POST', url: `/api/telegram/webhook/${key}`, payload: {} });
  assert.equal((await post('test-secret')).statusCode, 403);
  assert.equal((await post('null')).statusCode, 403);
  assert.equal((await post(webhookKey(rt.cfg.telegram)!)).statusCode, 200);
  assert.equal(webhookKey({ botToken: null, webhookSecret: null }), null);
});

test('an edited message is not a second SMS, and a repeated update neither', async () => {
  const peer = '+15550001111';
  const first = message(`/sms ${peer} hello there`);
  await update(first);
  await update(first);
  assert.equal((await thread(peer)).length, 1);
  await update({ edited_message: { ...first.message, text: `/sms ${peer} hello again` } });
  assert.equal((await thread(peer)).length, 1);
  assert.equal(smsIdFor('1', 2), smsIdFor('1', 2));
  assert.notEqual(smsIdFor('1', 2), smsIdFor('2', 2));
  assert.match(smsIdFor('1', 2), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('an unclear reply sends nothing instead of writing to the last person', async () => {
  await update(message('/sms +15550002222 first'));
  const before = await sentTexts();
  said.length = 0;
  await update(message('call you back', { reply_to_message: { from: { is_bot: true }, text: '📵 Missed call' } }));
  assert.equal(await sentTexts(), before);
  assert.match(said.at(-1)!, /nothing was sent/);
});

test('which message a reply belongs to', () => {
  const alert = (data: string) => ({ reply_to_message: { from: { is_bot: true }, text: '📩', reply_markup: { inline_keyboard: [[{ copy_text: {} }], [{ callback_data: data }]] } } });
  assert.deepEqual(answeredAlert(alert('r:00000000-0000-4000-8000-000000000009:1')), { smsId: '00000000-0000-4000-8000-000000000009' });
  assert.equal(answeredAlert(alert('tg:recent')), 'unclear');
  assert.equal(answeredAlert({ reply_to_message: { from: { is_bot: true }, text: '↩️ Reply mode ready' } }), null);
  assert.equal(answeredAlert({ reply_to_message: { from: { is_bot: false }, text: 'x' } }), null);
  assert.equal(answeredAlert({}), null);
});

test('a stranger gets help only, and no foreign gateway', async () => {
  await update(message('/use demo-android-gateway', {}, '99'));
  await update({ callback_query: { id: '1', data: 'tg:status', message: { chat: { id: 99 } } } });
  assert.ok(said.filter(Boolean).every((t) => t.includes('not connected yet')), said.join());
  said.length = 0;
  await update(message('/use someone-elses-phone'));
  assert.match(said.at(-1)!, /isn’t linked/);
});

test('the SIM that is in the phone sends', () => {
  assert.equal(simToUse(0, [1]), 1);
  assert.equal(simToUse(1, [0]), 0);
  assert.equal(simToUse(1, [0, 1]), 1);
  assert.equal(simToUse(null, []), 0);
  assert.equal(simToUse(1, []), 1);
});
