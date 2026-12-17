import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { CallSession, callerIdFor, type SessionDeps } from '../src/relay/session.js';
import { ScriptedLlm, type Round } from '../src/llm/scripted.js';
import type { LlmRequest } from '../src/llm/types.js';
import { Store } from '../src/store.js';

const NOW = Date.parse('2026-12-08T09:00:00+05:30');
const PHONE = '+919800000001';
const SECRET = 'test-secret';

function harness(rounds: ConstructorParameters<typeof ScriptedLlm>[0], o: { store?: Store; weatherFails?: boolean; maxCallSeconds?: number; fillerAfterMs?: number } = {}) {
  const store = o.store ?? new Store(':memory:');
  const llm = new ScriptedLlm(rounds);
  const sent: Record<string, unknown>[] = [];
  const logs: { event: string; data?: Record<string, unknown> }[] = [];
  const deps: SessionDeps = {
    llm,
    store,
    tools: {
      store,
      sampleMode: true,
      transportRsPerQuintalKm: 1,
      now: () => NOW,
      weather: {
        forecast: async (district) => {
          if (o.weatherFails) throw new Error('down');
          return { district, days: [], rainLikelyOn: ['2026-12-09'], source: 'Open-Meteo' as const };
        },
      },
    },
    phoneHashSecret: SECRET,
    maxCallSeconds: o.maxCallSeconds ?? 600,
    now: () => NOW,
    log: (event, data) => logs.push({ event, data }),
    hangupDelayMs: () => 0,
    ...(o.fillerAfterMs !== undefined ? { fillerAfterMs: o.fillerAfterMs } : {}),
  };
  const s = new CallSession({ send: (m) => sent.push(m) }, deps);
  const msg = (m: Record<string, unknown>) => s.handle(JSON.stringify(m));
  const setup = (extra: Record<string, unknown> = {}) =>
    msg({ type: 'setup', callSid: 'CA1', from: PHONE, to: '+15550000000', direction: 'inbound', customParameters: {}, ...extra });
  const say = (text: string) => msg({ type: 'prompt', voicePrompt: text, lang: 'hi-IN', last: true });
  const spoken = () => sent.filter((m) => m.type === 'text').map((m) => m.token).join('');
  return { s, llm, sent, logs, store, msg, setup, say, spoken };
}

const lastUserText = (r: LlmRequest) => r.contents[r.contents.length - 1]!.parts.map((p) => p.text ?? '').join(' ');

test('streams the answer word by word, tags the language once, and closes the reply', async () => {
  const h = harness([{ text: ['नमस्ते, ', 'आज भाव ठीक है।'] }]);
  h.setup();
  h.say('प्याज़ का भाव क्या है?');
  await h.s.idle();
  assert.deepEqual(h.sent, [
    { type: 'text', token: 'नमस्ते, ', last: false, lang: 'hi-IN' },
    { type: 'text', token: 'आज भाव ठीक है।', last: false },
    { type: 'text', token: '', last: true },
  ]);
  const req = h.llm.requests[0]!;
  assert.match(req.system, /Reply in Hindi \(hi-IN\)/);
  assert.equal(req.contents[1]!.role, 'model', 'the welcome greeting is part of the conversation');
  assert.equal(lastUserText(req), 'प्याज़ का भाव क्या है?');
});

test('fills the silence while prices are fetched, then answers from the tool result', async () => {
  let toolResult: Record<string, unknown> | undefined;
  const h = harness([
    { calls: [{ name: 'get_mandi_prices', args: { commodity: 'onion', district: 'nashik' } }] },
    (req) => {
      toolResult = req.contents[req.contents.length - 1]!.parts[0]!.functionResponse!.response;
      return { text: ['लासलगाव में भाव अच्छा है।'] };
    },
  ]);
  h.setup();
  h.say('नाशिक में प्याज़ का भाव');
  await h.s.idle();
  assert.deepEqual(h.sent[0], { type: 'text', token: 'एक पल, आज के भाव देख रहे हैं।', last: true, lang: 'hi-IN' });
  assert.equal(h.sent[1]!.lang, 'hi-IN', 'the answer starts a new reply');
  assert.equal(toolResult!.found, true);
  assert.equal(toolResult!.sample, true);
  assert.ok(Array.isArray(toolResult!.bestNearby));
  const second = h.llm.requests[1]!.contents;
  assert.equal(second[second.length - 2]!.parts[0]!.functionCall!.name, 'get_mandi_prices');
});

test('a slow model start gets one short filler, then the answer as a new reply', async () => {
  const h = harness([{ text: ['आज ', 'प्याज़ का भाव अच्छा है।'], waitMs: 60 }], { fillerAfterMs: 20 });
  h.setup();
  h.say('प्याज़ का भाव?');
  await h.s.idle();
  assert.deepEqual(h.sent[0], { type: 'text', token: 'जी, एक पल।', last: true, lang: 'hi-IN' });
  assert.equal(h.sent.filter((m) => m.token === 'जी, एक पल।').length, 1, 'said once only');
  assert.equal(h.sent[1]!.lang, 'hi-IN', 'the answer starts a new reply');
  assert.match(h.spoken(), /प्याज़ का भाव अच्छा है।$/);
  const history = h.llm.requests.length;
  assert.equal(history, 1);
});

test('a fast answer gets no filler', async () => {
  const h = harness([{ text: ['आज भाव ठीक है।'], waitMs: 5 }], { fillerAfterMs: 200 });
  h.setup();
  h.say('प्याज़ का भाव?');
  await h.s.idle();
  await sleep(250);
  assert.equal(h.spoken(), 'आज भाव ठीक है।');
});

test('a barge-in stops the answer and the conversation keeps only what the caller heard', async () => {
  const h = harness([{ text: ['पहला हिस्सा। ', 'दूसरा। ', 'तीसरा। ', 'चौथा।'], waitMs: 25 }, { text: ['ठीक है।'] }]);
  h.setup();
  h.say('सोयाबीन का भाव');
  await sleep(40);
  h.msg({ type: 'interrupt', utteranceUntilInterrupt: 'पहला हिस्सा।', durationUntilInterruptMs: 300 });
  h.say('लातूर में');
  await h.s.idle();
  assert.ok(!h.spoken().includes('चौथा'), 'generation stopped');
  const ctx = h.llm.requests[1]!.contents;
  assert.equal(ctx[ctx.length - 2]!.parts[0]!.text, 'पहला हिस्सा।... [cut off by the caller]');
  assert.equal(lastUserText(h.llm.requests[1]!), 'लातूर में');
});

test('a barge-in after the answer was sent trims the stored answer', async () => {
  const h = harness([{ text: ['एक लंबा जवाब जो पूरा नहीं सुना गया।'] }, { text: ['ठीक।'] }]);
  h.setup();
  h.say('भाव');
  await h.s.idle();
  h.msg({ type: 'interrupt', utteranceUntilInterrupt: 'एक लंबा', durationUntilInterruptMs: 400 });
  h.say('रुकिए');
  await h.s.idle();
  const ctx = h.llm.requests[1]!.contents;
  assert.equal(ctx[ctx.length - 2]!.parts[0]!.text, 'एक लंबा... [cut off by the caller]');
});

test('keypad 2 switches to Marathi; the next turn knows why', async () => {
  const h = harness([{ text: ['सोयाबीनचा भाव चांगला आहे.'] }]);
  h.setup();
  h.msg({ type: 'dtmf', digit: '2' });
  await h.s.idle();
  assert.deepEqual(h.sent[0], { type: 'language', ttsLanguage: 'mr-IN', transcriptionLanguage: 'mr-IN' });
  assert.deepEqual(h.sent[1], { type: 'text', token: 'ठीक आहे, आता मराठीत बोलूया. कोणत्या पिकाचा भाव हवा आहे?', last: true, lang: 'mr-IN' });
  h.say('सोयाबीन');
  await h.s.idle();
  const req = h.llm.requests[0]!;
  assert.match(req.system, /Reply in Marathi \(mr-IN\)/);
  assert.match(lastUserText(req), /\[Caller pressed 2: language is now Marathi/);
  assert.equal(h.sent[2]!.lang, 'mr-IN');
});

test('keypad 9 repeats the last answer without the filler', async () => {
  const h = harness([{ calls: [{ name: 'get_weather', args: { district: 'latur' } }] }, { text: ['उद्या पाऊस येऊ शकतो.'] }]);
  h.setup();
  h.say('हवामान');
  await h.s.idle();
  h.msg({ type: 'dtmf', digit: '9' });
  await h.s.idle();
  assert.deepEqual(h.sent[h.sent.length - 1], { type: 'text', token: 'उद्या पाऊस येऊ शकतो.', last: true, lang: 'hi-IN' });
});

test('the model can switch language itself when the caller speaks Marathi', async () => {
  const h = harness([{ calls: [{ name: 'set_language', args: { language: 'mr-IN' } }] }, { text: ['नमस्कार, सांगा.'] }]);
  h.setup();
  h.say('मला कांद्याचा भाव पाहिजे');
  await h.s.idle();
  assert.deepEqual(h.sent[0], { type: 'language', ttsLanguage: 'mr-IN', transcriptionLanguage: 'mr-IN' });
  assert.deepEqual(h.sent[1], { type: 'text', token: 'नमस्कार, सांगा.', last: false, lang: 'mr-IN' });
  assert.match(h.llm.requests[1]!.system, /Reply in Marathi/);
});

test('goodbye plus end_call hangs up after speaking, without another model round', async () => {
  const h = harness([{ text: ['धन्यवाद, नमस्ते!'], calls: [{ name: 'end_call', args: { reason: 'caller-done' } }] }]);
  h.setup();
  h.say('बस, धन्यवाद');
  await h.s.idle();
  await sleep(5);
  assert.equal(h.llm.requests.length, 1);
  assert.deepEqual(h.sent[h.sent.length - 1], { type: 'end', handoffData: '{"reason":"caller-done"}' });
  h.say('हैलो?');
  await h.s.idle();
  assert.equal(h.llm.requests.length, 1, 'nothing more after the call ended');
});

test('a failing data source and a failing model both leave the call usable', async () => {
  const h = harness(
    [
      { calls: [{ name: 'get_weather', args: { district: 'latur' } }] },
      (req) => ({ text: [JSON.stringify(req.contents[req.contents.length - 1]!.parts[0]!.functionResponse!.response)] }),
      { fail: new Error('503') },
      { text: ['अब ठीक है।'] },
    ],
    { weatherFails: true },
  );
  h.setup();
  h.say('मौसम');
  await h.s.idle();
  assert.match(h.spoken(), /not responding/);
  h.say('भाव');
  await h.s.idle();
  assert.match(h.spoken(), /माफ़ कीजिए, अभी जवाब देने में दिक्कत/);
  h.say('फिर से');
  await h.s.idle();
  assert.match(h.spoken(), /अब ठीक है।$/);
  assert.ok(h.logs.some((l) => l.event === 'tool-failed'));
  assert.ok(h.logs.some((l) => l.event === 'turn-failed'));
});

test('callbacks: booked for the calling number only, within allowed hours', async () => {
  const book = (time: string): Round => ({ calls: [{ name: 'schedule_callback', args: { date: '2026-12-09', time, commodity: 'onion', district: 'nashik' } }] });
  const results: Record<string, unknown>[] = [];
  const record = (req: LlmRequest): Round => {
    results.push(req.contents[req.contents.length - 1]!.parts[0]!.functionResponse!.response);
    return { text: ['ठीक है।'] };
  };
  const h = harness([book('07:30'), record, book('23:00'), record]);
  h.setup();
  h.say('कल सुबह साढ़े सात बजे कॉल करना');
  await h.s.idle();
  h.say('रात 11 बजे भी');
  await h.s.idle();
  assert.equal(results[0]!.ok, true);
  assert.match(String(results[1]!.error), /between 06:00 and 20:59/);
  const pending = h.store.pendingCallbacksFor(callerIdFor(PHONE, SECRET));
  assert.equal(pending.length, 1);
  assert.equal(pending[0]!.phone, PHONE);
  assert.equal(pending[0]!.dueAt, Date.parse('2026-12-09T07:30:00+05:30'));

  const anon = harness([book('07:30'), record]);
  anon.setup({ from: 'anonymous' });
  anon.say('कॉल करना');
  await anon.s.idle();
  assert.match(String(results[2]!.error), /hidden/);
  assert.match(anon.llm.requests[0]!.system, /number is hidden/);
});

test('remembered callers are greeted with their crop in their language; forget_caller erases them', async () => {
  const store = new Store(':memory:');
  const first = harness([{ calls: [{ name: 'remember_caller', args: { district: 'latur', crops: ['soybean', 'tur'] } }] }, { text: ['ठीक है, याद रखेंगे।'] }], { store });
  first.setup();
  first.msg({ type: 'dtmf', digit: '2' });
  first.say('हो, लक्षात ठेवा');
  await first.s.idle();
  first.s.close();
  const id = callerIdFor(PHONE, SECRET);
  assert.deepEqual(store.getCaller(id), { id, language: 'mr-IN', district: 'latur', crops: ['soybean', 'tur'], updatedAt: NOW });

  const again = harness([{ calls: [{ name: 'forget_caller' }] }, { text: ['ठीक आहे.'] }], { store });
  again.setup();
  again.say('माझी माहिती विसरा');
  await again.s.idle();
  const req = again.llm.requests[0]!;
  assert.match(req.system, /Reply in Marathi/);
  assert.match(req.system, /district: latur; crops: soybean, tur/);
  assert.equal(req.contents[1]!.parts[0]!.text, 'नमस्कार! भाव बोलो मध्ये पुन्हा स्वागत आहे. आजही सोयाबीन चा भाव सांगू, की दुसरे पीक?');
  assert.equal(store.getCaller(id), null);
});

test('an answered callback starts with the prices straight away', async () => {
  const store = new Store(':memory:');
  const id = store.addCallback({ phone: PHONE, callerId: callerIdFor(PHONE, SECRET), dueAt: NOW, language: 'en-IN', commodity: 'tur', district: 'latur', createdAt: NOW - 1000 });
  store.markCallback(id, 'calling', { callSid: 'CAout', placedAt: NOW });
  const h = harness([{ text: ['Tur in Latur is steady today.'] }], { store });
  h.setup({ direction: 'outbound-api', from: '+15550000000', to: PHONE, customParameters: { callbackId: String(id), lang: 'en-IN' } });
  await h.s.idle();
  assert.match(lastUserText(h.llm.requests[0]!), /answered the callback.*tur prices for latur/);
  assert.match(h.llm.requests[0]!.system, /outbound callback/);
  assert.equal(h.sent[0]!.lang, 'en-IN');
  assert.equal(store.getCallback(id)!.status, 'done');
});

test('a call that runs past the limit says goodbye and hangs up; the call is logged', async () => {
  const h = harness([], { maxCallSeconds: 0.03 });
  h.setup();
  await sleep(60);
  await h.s.idle();
  assert.match(h.spoken(), /धन्यवाद/);
  assert.deepEqual(h.sent[h.sent.length - 1], { type: 'end', handoffData: '{"reason":"time-limit"}' });
  h.s.close();
  assert.equal(h.store.latencyStats().calls, 1);
});

test('ignores malformed messages and partial prompts', async () => {
  const h = harness([]);
  h.s.handle('not json');
  h.setup();
  h.msg({ type: 'prompt', voicePrompt: 'आधा', last: false });
  h.msg({ type: 'info', name: 'configUpdated' });
  await h.s.idle();
  assert.equal(h.llm.requests.length, 0);
  assert.ok(h.logs.some((l) => l.event === 'bad-message'));
});
