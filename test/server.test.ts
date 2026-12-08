import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { loadConfig } from '../src/config.js';
import { ScriptedLlm } from '../src/llm/scripted.js';
import { callerIdFor } from '../src/relay/session.js';
import { CallbackScheduler } from '../src/scheduler.js';
import { createServer } from '../src/server.js';
import { Store } from '../src/store.js';
import { twilioSignature } from '../src/twilio/signature.js';

const TOKEN = 'test-auth-token';
const PUBLIC = 'https://bhav.example';
const PHONE = '+919800000001';
const NOW = Date.parse('2026-12-08T09:00:00+05:30');

async function start(rounds: ConstructorParameters<typeof ScriptedLlm>[0] = []) {
  const config = loadConfig({ TWILIO_AUTH_TOKEN: TOKEN, PUBLIC_URL: `${PUBLIC}/`, PHONE_HASH_SECRET: 's', TWILIO_PHONE_NUMBER: '+15550000000' });
  const store = new Store(':memory:');
  const tools = { store, sampleMode: true, transportRsPerQuintalKm: 1, now: () => NOW, weather: { forecast: async () => { throw new Error('unused'); } } };
  const { server, sessions } = createServer({
    config,
    store,
    sampleMode: true,
    llmName: 'scripted',
    log: () => {},
    env: {},
    session: { llm: new ScriptedLlm(rounds), store, tools, phoneHashSecret: 's', maxCallSeconds: 600, now: () => NOW, log: () => {}, hangupDelayMs: () => 0 },
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const post = (path: string, params: Record<string, string>, sign = true) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(sign ? { 'X-Twilio-Signature': twilioSignature(TOKEN, PUBLIC + path, params) } : {}),
      },
      body: new URLSearchParams(params),
    });
  const stop = () => new Promise<void>((r) => server.close(() => r()));
  return { port, store, sessions, post, stop, config };
}

test('incoming call: unsigned or tampered webhooks are refused, signed ones get the relay', async () => {
  const app = await start();
  try {
    const params = { CallSid: 'CA1', From: PHONE, To: '+15550000000' };
    assert.equal((await app.post('/voice/incoming', params, false)).status, 403);
    const forged = await fetch(`http://127.0.0.1:${app.port}/voice/incoming`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': twilioSignature(TOKEN, `${PUBLIC}/voice/incoming`, params) },
      body: new URLSearchParams({ ...params, From: '+919999999999' }),
    });
    assert.equal(forged.status, 403);
    const res = await app.post('/voice/incoming', params);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type')!, /text\/xml/);
    const xml = await res.text();
    assert.match(xml, /<ConversationRelay url="wss:\/\/bhav.example\/relay" language="hi-IN"/);
    assert.match(xml, /action="https:\/\/bhav.example\/voice\/after\?lang=hi-IN"/);
    assert.match(xml, /welcomeGreeting="नमस्ते! भाव बोलो में आपका स्वागत है।/);
    assert.match(xml, /<Parameter name="lang" value="hi-IN"\/>/);
  } finally {
    await app.stop();
  }
});

test('a known caller is greeted in their saved language', async () => {
  const app = await start();
  try {
    app.store.saveCaller({ id: callerIdFor(PHONE, 's'), language: 'mr-IN', district: 'latur', crops: ['soybean'], updatedAt: NOW });
    const xml = await (await app.post('/voice/incoming', { CallSid: 'CA2', From: PHONE })).text();
    assert.match(xml, /language="mr-IN"/);
    assert.match(xml, /आजही सोयाबीन चा भाव सांगू/);
  } finally {
    await app.stop();
  }
});

function connect(port: number, headers: Record<string, string>): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/relay`, { headers });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
  });
}

test('the relay WebSocket needs a valid Twilio signature, then carries a whole exchange', async () => {
  const app = await start([{ text: ['नमस्ते, ', 'भाव बताते हैं।'] }]);
  try {
    await assert.rejects(connect(app.port, {}), /HTTP 403/);
    await assert.rejects(connect(app.port, { 'X-Twilio-Signature': twilioSignature('wrong', `wss://bhav.example/relay`) }), /HTTP 403/);
    const ws = await connect(app.port, { 'X-Twilio-Signature': twilioSignature(TOKEN, 'wss://bhav.example/relay') });
    const got: Record<string, unknown>[] = [];
    const done = new Promise<void>((resolve) =>
      ws.on('message', (d) => {
        const m = JSON.parse(String(d)) as Record<string, unknown>;
        got.push(m);
        if (m.last === true) resolve();
      }),
    );
    ws.send(JSON.stringify({ type: 'setup', callSid: 'CA3', from: PHONE, to: '+15550000000', direction: 'inbound', customParameters: { lang: 'hi-IN' } }));
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'प्याज़ का भाव', lang: 'hi-IN', last: true }));
    await done;
    assert.deepEqual(got.map((m) => m.token), ['नमस्ते, ', 'भाव बताते हैं।', '']);
    assert.equal(app.sessions.size, 1);
    ws.close();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(app.sessions.size, 0);
    assert.equal(app.store.latencyStats().calls, 1);
  } finally {
    await app.stop();
  }
});

test('callback webhook only connects the number the callback was booked for', async () => {
  const app = await start();
  try {
    const id = app.store.addCallback({ phone: PHONE, callerId: callerIdFor(PHONE, 's'), dueAt: NOW, language: 'hi-IN', commodity: 'onion', district: 'nashik', createdAt: NOW });
    const path = `/voice/callback?id=${id}`;
    assert.match(await (await app.post(path, { To: PHONE })).text(), /<Hangup\/>/, 'not placed yet');
    app.store.markCallback(id, 'calling', { callSid: 'CAout', placedAt: NOW });
    assert.match(await (await app.post(path, { To: '+919999999999' })).text(), /<Hangup\/>/);
    const xml = await (await app.post(path, { To: PHONE }));
    const body = await xml.text();
    assert.match(body, new RegExp(`<Parameter name="callbackId" value="${id}"/>`));
    assert.match(body, /आपने प्याज़ का भाव पूछा था/);
  } finally {
    await app.stop();
  }
});

test('after the relay: a failed session gets a spoken apology, a normal end hangs up', async () => {
  const app = await start();
  try {
    const failed = await (await app.post('/voice/after?lang=mr-IN', { CallSid: 'CA4', SessionStatus: 'failed', ErrorCode: '64102' })).text();
    assert.match(failed, /<Say language="mr-IN" voice="Google.mr-IN-Standard-A">माफ करा, सध्या तांत्रिक अडचण आहे./);
    const ok = await (await app.post('/voice/after?lang=hi-IN', { CallSid: 'CA5', SessionStatus: 'completed', HandoffData: '{"reason":"caller-done"}' })).text();
    assert.match(ok, /<Hangup\/>/);
    const health = (await (await fetch(`http://127.0.0.1:${app.port}/health`)).json()) as Record<string, unknown>;
    assert.equal(health.ok, true);
    assert.deepEqual(health.prices, { latestDate: null, rows: 0, sample: true });
    assert.equal((await fetch(`http://127.0.0.1:${app.port}/nope`)).status, 404);
  } finally {
    await app.stop();
  }
});

test('scheduler places due callbacks, retries once, and respects the daily cap', async () => {
  const store = new Store(':memory:');
  let now = NOW;
  const add = (dueAt: number) =>
    store.addCallback({ phone: PHONE, callerId: 'c', dueAt, language: 'hi-IN', commodity: 'onion', district: 'nashik', createdAt: NOW - 60_000 });
  const ok = add(NOW - 1000);
  const flaky = add(NOW - 500);
  const later = add(NOW + 3_600_000);
  const placed: number[] = [];
  let failNext = true;
  const scheduler = new CallbackScheduler(
    store,
    async (cb) => {
      if (cb.id === flaky && failNext) throw new Error('Twilio 500');
      placed.push(cb.id);
      return `CA${cb.id}`;
    },
    { perDay: 2, now: () => now, log: () => {} },
  );
  await scheduler.tick();
  assert.deepEqual(placed, [ok]);
  assert.equal(store.getCallback(ok)!.status, 'calling');
  assert.equal(store.getCallback(flaky)!.status, 'pending');
  assert.equal(store.getCallback(later)!.status, 'pending');
  failNext = false;
  now += 6 * 60_000;
  await scheduler.tick();
  assert.deepEqual(placed, [ok, flaky]);
  now = NOW + 3_600_000;
  await scheduler.tick();
  assert.deepEqual(placed, [ok, flaky], 'daily cap of 2 callbacks reached');
  assert.equal(store.getCallback(later)!.status, 'pending');

  const off = new CallbackScheduler(store, null, { perDay: 3, now: () => now, log: () => {} });
  await off.tick();
  assert.equal(store.getCallback(later)!.status, 'failed', 'without Twilio settings a callback cannot be made');
});
