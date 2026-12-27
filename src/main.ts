import { existsSync } from 'node:fs';
import { loadConfig } from './config.js';
import { refreshFromDataGov } from './data/prices.js';
import { WeatherService } from './data/weather.js';
import { GeminiLlm } from './llm/gemini.js';
import { OfflineLlm } from './llm/scripted.js';
import type { Llm } from './llm/types.js';
import { CallbackScheduler } from './scheduler.js';
import { createServer } from './server.js';
import { Store } from './store.js';
import { createCall } from './twilio/rest.js';
import { startKeepAwake } from './keepAwake.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const config = loadConfig();

const log = (event: string, data: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));

const store = new Store(config.databasePath);
const sampleMode = !config.dataGovKey;
const llm: Llm = config.gemini.apiKey
  ? new GeminiLlm({ apiKey: config.gemini.apiKey, model: config.gemini.model, thinkingBudget: config.gemini.thinkingBudget })
  : new OfflineLlm();

if (!config.gemini.apiKey) log('warning', { message: 'GEMINI_API_KEY not set: using the rule-based offline model' });
if (sampleMode) log('warning', { message: 'DATA_GOV_IN_API_KEY not set: answering from sample prices' });
if (config.phoneHashSecretIsEphemeral) log('warning', { message: 'PHONE_HASH_SECRET not set: saved callers are forgotten on restart' });
if (config.allowUnsigned) log('warning', { message: 'ALLOW_UNSIGNED=1: Twilio signatures are not checked (local testing only)' });
else if (!config.twilio.authToken) log('warning', { message: 'TWILIO_AUTH_TOKEN not set: all Twilio requests will be rejected' });

const { server, sessions } = createServer({
  config,
  store,
  sampleMode,
  llmName: llm.name,
  log,
  session: {
    llm,
    store,
    tools: {
      store,
      weather: new WeatherService(),
      sampleMode,
      transportRsPerQuintalKm: config.transportRsPerQuintalKm,
      now: Date.now,
    },
    phoneHashSecret: config.phoneHashSecret,
    maxCallSeconds: config.maxCallSeconds,
    now: Date.now,
    log,
  },
});

// Prices: refresh at start and every two hours, so calls answer from local data.
async function refreshPrices(): Promise<void> {
  if (!config.dataGovKey) return;
  try {
    log('prices-refreshed', { ...(await refreshFromDataGov(config.dataGovKey, store)) });
  } catch (e) {
    log('prices-refresh-failed', { error: String(e) });
    // data.gov.in is sometimes slow or down: try again soon instead of waiting two hours.
    setTimeout(() => void refreshPrices(), 5 * 60_000).unref();
  }
}

const { accountSid, authToken, phoneNumber } = config.twilio;
const scheduler = new CallbackScheduler(
  store,
  accountSid && authToken && phoneNumber && config.publicUrl
    ? (cb) => createCall({ accountSid, authToken }, { to: cb.phone, from: phoneNumber, url: `${config.publicUrl}/voice/callback?id=${cb.id}` })
    : null,
  { perDay: config.outboundCallsPerDay, now: Date.now, log },
);

const timers = [
  setInterval(() => void refreshPrices(), 2 * 3_600_000),
  setInterval(() => void scheduler.tick(), 30_000),
  setInterval(() => store.prune(Date.now()), 6 * 3_600_000),
];
void refreshPrices();
store.prune(Date.now());

server.listen(config.port, () => log('listening', { port: config.port, model: llm.name, sampleMode }));

// While judges may call, the server visits its own public address so Render's free plan does not put it to
// sleep (a cold start takes longer than Twilio waits for the webhook).
const keep = startKeepAwake({
  url: process.env.KEEP_AWAKE_URL || config.publicUrl || process.env.RENDER_EXTERNAL_URL,
  path: '/health',
  from: process.env.KEEP_AWAKE_FROM,
  until: process.env.KEEP_AWAKE_UNTIL,
});
if (keep) {
  log('keep-awake', { target: keep.target, from: keep.from === undefined ? 'now' : new Date(keep.from).toISOString(), until: new Date(keep.until).toISOString() });
}

function shutdown(): void {
  log('shutting-down', { activeCalls: sessions.size });
  for (const t of timers) clearInterval(t);
  keep?.stop();
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
