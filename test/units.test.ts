import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidTwilioHandshake, isValidTwilioRequest, twilioSignature } from '../src/twilio/signature.js';
import { relayTwiml, sayAndHangup } from '../src/twilio/twiml.js';
import { answerPrices, normaliseRecord, refreshFromDataGov } from '../src/data/prices.js';
import { districtByKey, roadKm } from '../src/data/places.js';
import { sampleRows } from '../src/data/sample.js';
import { WeatherService } from '../src/data/weather.js';
import { Store, type PriceRow } from '../src/store.js';

// --- Twilio signatures ---

test('signature matches the worked example in Twilio security docs', () => {
  const params = { CallSid: 'CA1234567890ABCDE', Caller: '+14158675310', Digits: '1234', From: '+14158675310', To: '+18005551212' };
  const url = 'https://example.com/myapp.php?foo=1&bar=2';
  assert.equal(twilioSignature('12345', url, params), 'L/OH5YylLD5NRKLltdqwSvS0BnU=');
  assert.ok(isValidTwilioRequest('12345', 'L/OH5YylLD5NRKLltdqwSvS0BnU=', url, params));
  assert.ok(!isValidTwilioRequest('12345', 'L/OH5YylLD5NRKLltdqwSvS0BnU=', url, { ...params, Digits: '9999' }));
  assert.ok(!isValidTwilioRequest('12345', undefined, url, params));
  assert.ok(!isValidTwilioRequest('wrong', 'L/OH5YylLD5NRKLltdqwSvS0BnU=', url, params));
});

test('websocket handshake accepts the URL with or without a trailing slash', () => {
  const withSlash = twilioSignature('tok', 'wss://bhav.example/relay/');
  assert.ok(isValidTwilioHandshake('tok', withSlash, 'wss://bhav.example/relay'));
  assert.ok(isValidTwilioHandshake('tok', twilioSignature('tok', 'wss://bhav.example/relay'), 'wss://bhav.example/relay'));
  assert.ok(!isValidTwilioHandshake('tok', withSlash, 'wss://evil.example/relay'));
});

// --- TwiML ---

test('relay TwiML declares all three languages, escapes text and passes parameters', () => {
  const xml = relayTwiml({
    wsUrl: 'wss://bhav.example/relay',
    actionUrl: 'https://bhav.example/voice/after?lang=hi-IN&x=1',
    lang: 'hi-IN',
    greeting: 'Say "hi" & <wave>',
    parameters: { callbackId: '7' },
    env: {},
  });
  assert.match(xml, /<ConversationRelay url="wss:\/\/bhav.example\/relay" language="hi-IN" ttsProvider="ElevenLabs"/);
  assert.match(xml, /action="https:\/\/bhav.example\/voice\/after\?lang=hi-IN&amp;x=1"/);
  assert.match(xml, /welcomeGreeting="Say &quot;hi&quot; &amp; &lt;wave&gt;"/);
  assert.match(xml, /dtmfDetection="true"/);
  for (const code of ['hi-IN', 'mr-IN', 'en-IN']) assert.match(xml, new RegExp(`<Language code="${code}"`));
  assert.match(xml, /<Language code="mr-IN" ttsProvider="Google" voice="mr-IN-Standard-A" transcriptionProvider="Google" speechModel="long"\/>/);
  assert.match(xml, /<Parameter name="callbackId" value="7"\/>/);
});

test('voices can be changed per language through the environment', () => {
  const xml = relayTwiml({ wsUrl: 'wss://x/relay', actionUrl: 'https://x/a', lang: 'en-IN', env: { VOICE_EN: 'en-IN-Neural2-A', TTS_PROVIDER_EN: 'Google' } });
  assert.match(xml, /<Language code="en-IN" ttsProvider="Google" voice="en-IN-Neural2-A"/);
  assert.match(sayAndHangup('mr-IN', 'a & b'), /<Say language="mr-IN" voice="Google.mr-IN-Standard-A">a &amp; b<\/Say>/);
});

// --- prices ---

test('normalises both field spellings used by data.gov.in and skips crops we do not cover', () => {
  const a = normaliseRecord({ state: 'Maharashtra', district: 'Nashik', market: 'Lasalgaon APMC', commodity: 'Onion', variety: 'Red', grade: 'FAQ', arrival_date: '8/12/2026', min_price: '1800', max_price: '2600', modal_price: '2350' });
  assert.deepEqual(a, { date: '2026-12-08', district: 'nashik', market: 'Lasalgaon', commodity: 'onion', variety: 'Red', min: 1800, max: 2600, modal: 2350 });
  const b = normaliseRecord({ State: 'Maharashtra', District: 'Ahmednagar', Market: 'Rahuri', Commodity: 'Arhar (Tur/Red Gram)(Whole)', Variety: 'Other', Arrival_Date: '07/12/2026', Min_x0020_Price: '6800', Max_x0020_Price: '7400', Modal_x0020_Price: '7100' });
  assert.equal(b?.commodity, 'tur');
  assert.equal(b?.district, 'ahilyanagar');
  assert.equal(b?.modal, 7100);
  assert.equal(normaliseRecord({ district: 'Nashik', market: 'X', commodity: 'Saffron', arrival_date: '08/12/2026', modal_price: '1' }), undefined);
  assert.equal(normaliseRecord({ district: 'Nashik', market: 'X', commodity: 'Onion', arrival_date: '08/12/2026', modal_price: '0' }), undefined);
});

test('reads the spellings the live data uses and drops per-bunch prices', () => {
  const live = { state: 'Maharashtra', variety: 'Other', grade: 'Local', arrival_date: '13/12/2026' };
  const a = normaliseRecord({ ...live, district: 'Chattrapati Sambhajinagar', market: 'APMC Chattrapati Sambhajinagar ', commodity: 'Lime', min_price: 2000, max_price: 3200, modal_price: 2600 });
  assert.equal(a?.district, 'chhatrapati_sambhajinagar');
  assert.equal(a?.market, 'Chattrapati Sambhajinagar');
  assert.equal(a?.commodity, 'lemon');
  const crop = (commodity: string) => normaliseRecord({ ...live, district: 'Amarawati', market: 'Varud(Rajura Bazar)', commodity, min_price: 8000, max_price: 9000, modal_price: 8800 })?.commodity;
  assert.equal(crop('Red gram/Arhar/Tur(whole)'), 'tur');
  assert.equal(crop('Paddy(Common)'), 'paddy');
  assert.equal(crop('Ladies Finger'), 'okra');
  assert.equal(normaliseRecord({ ...live, district: 'Pune', market: 'Pune(Khadiki)', commodity: 'Coriander(Leaves)', min_price: 5, max_price: 7, modal_price: 6 }), undefined);
});

const row = (market: string, district: string, modal: number, date = '2026-12-08', variety = 'Other'): PriceRow => ({
  date, district, market, commodity: 'onion', variety, min: modal - 200, max: modal + 200, modal,
});

test('ranks nearby markets by price after transport and leaves out far ones', () => {
  const rows = [row('Lasalgaon', 'nashik', 2400), row('Rahuri', 'ahilyanagar', 2700), row('Pune', 'pune', 2600), row('Nagpur', 'nagpur', 3000)];
  const a = answerPrices(rows, { commodity: 'onion', district: 'nashik' }, { today: '2026-12-08', transportRsPerQuintalKm: 1, sample: false });
  const nashik = districtByKey('nashik')!;
  const km = roadKm(nashik, districtByKey('ahilyanagar')!);
  assert.ok(km > 150 && km < 250, `Nashik to Ahilyanagar ${km} km`);
  assert.deepEqual(a.bestNearby!.map((m) => m.market), ['Rahuri', 'Lasalgaon', 'Pune']);
  assert.equal(a.bestNearby![0]!.priceAfterTransport, 2700 - km);
  assert.equal(a.home!.markets[0]!.market, 'Lasalgaon');
  assert.equal(a.daysOld, 0);
  assert.match(a.note!, /estimated/);
});

test('uses each market\'s latest report, averages varieties and drops stale markets', () => {
  const rows = [
    row('Lasalgaon', 'nashik', 2000, '2026-12-05'),
    row('Lasalgaon', 'nashik', 2400, '2026-12-07', 'Red'),
    row('Lasalgaon', 'nashik', 2600, '2026-12-07', 'White'),
    row('Old', 'nashik', 9000, '2026-12-01'),
  ];
  const a = answerPrices(rows, { commodity: 'onion', district: 'nashik' }, { today: '2026-12-08', transportRsPerQuintalKm: 1, sample: false });
  assert.deepEqual(a.home!.markets.map((m) => [m.market, m.modal]), [['Lasalgaon', 2500]]);
  assert.equal(a.latestDate, '2026-12-07');
  assert.equal(a.daysOld, 1);
  assert.deepEqual(a.trend, { market: 'Lasalgaon', fromDate: '2026-12-05', toDate: '2026-12-07', fromModal: 2000, toModal: 2500, change: 500 });
});

test('answers a named market, the state without a district, and an unknown crop', () => {
  const rows = [row('Lasalgaon', 'nashik', 2400), row('Solapur', 'solapur', 2550)];
  const opts = { today: '2026-12-08', transportRsPerQuintalKm: 1, sample: true };
  const a = answerPrices(rows, { commodity: 'onion', market: 'lasalgaon' }, opts);
  assert.equal(a.market?.modal, 2400);
  assert.equal(a.sample, true);
  assert.deepEqual(a.statewide!.top.map((m) => m.market), ['Solapur', 'Lasalgaon']);
  assert.match(answerPrices(rows, { commodity: 'onion', market: 'Vashi' }, opts).note!, /No recent report/);
  assert.equal(answerPrices(rows, { commodity: 'cotton' }, opts).found, false);
});

test('sample data covers today for the demo crops', () => {
  const rows = sampleRows('2026-12-08');
  for (const crop of ['onion', 'soybean', 'cotton', 'tur']) assert.ok(rows.some((r) => r.commodity === crop && r.date === '2026-12-08'), crop);
  assert.deepEqual(sampleRows('2026-12-08'), rows, 'deterministic');
});

test('refresh pages through data.gov.in and falls back to the other filter spelling', async () => {
  const store = new Store(':memory:');
  const urls: string[] = [];
  const fetchFn = (async (input: URL | RequestInfo) => {
    const url = String(input);
    urls.push(url);
    const records = url.includes('state.keyword')
      ? []
      : [{ state: 'Maharashtra', district: 'Latur', market: 'Latur', commodity: 'Soyabean', variety: 'Yellow', arrival_date: '08/12/2026', min_price: '4100', max_price: '4500', modal_price: '4350' }];
    return new Response(JSON.stringify({ records }), { status: 200 });
  }) as typeof fetch;
  const r = await refreshFromDataGov('KEY', store, fetchFn);
  assert.deepEqual(r, { fetched: 1, stored: 1, latestDate: '2026-12-08' });
  assert.equal(urls.length, 2);
  assert.match(urls[1]!, /filters%5Bstate%5D=Maharashtra/);
  assert.equal(store.pricesFor('soybean', '2026-12-01')[0]?.modal, 4350);
});

// --- weather ---

test('weather flags rainy days and caches for an hour', async () => {
  let calls = 0;
  const fetchFn = (async () => {
    calls++;
    return new Response(JSON.stringify({
      daily: {
        time: ['2026-12-08', '2026-12-09', '2026-12-10'],
        precipitation_sum: [0, 6.2, 0.4],
        precipitation_probability_max: [5, 80, 20],
        temperature_2m_max: [29.4, 26.1, 28],
        temperature_2m_min: [14, 17.2, 15],
        wind_speed_10m_max: [9, 21, 12],
      },
    }));
  }) as typeof fetch;
  let now = 0;
  const w = new WeatherService(fetchFn, () => now);
  const a = await w.forecast('latur');
  assert.deepEqual(a.rainLikelyOn, ['2026-12-09']);
  assert.equal(a.days[1]!.rainMm, 6.2);
  assert.equal((await w.forecast('latur', 1)).days.length, 1);
  assert.equal(calls, 1);
  now = 3_700_000;
  await w.forecast('latur');
  assert.equal(calls, 2);
  await assert.rejects(w.forecast('atlantis'));
});
