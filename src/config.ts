import { randomBytes } from 'node:crypto';

export interface Config {
  port: number;
  /** Public https origin Twilio reaches, e.g. https://bhav-bolo.onrender.com (no trailing slash). */
  publicUrl: string | null;
  twilio: { accountSid: string | null; authToken: string | null; phoneNumber: string | null };
  gemini: { apiKey: string | null; model: string; thinkingBudget: number | null };
  dataGovKey: string | null;
  databasePath: string;
  /** Key for hashing phone numbers into caller ids. */
  phoneHashSecret: string;
  phoneHashSecretIsEphemeral: boolean;
  /** Accept unsigned webhooks and WebSocket connections (local simulator only). */
  allowUnsigned: boolean;
  transportRsPerQuintalKm: number;
  outboundCallsPerDay: number;
  maxCallSeconds: number;
}

function text(v: string | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}

function num(v: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(v);
  return Number.isFinite(n) && v?.trim() !== '' && v !== undefined ? Math.min(max, Math.max(min, n)) : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const secret = text(env.PHONE_HASH_SECRET);
  const budget = text(env.GEMINI_THINKING_BUDGET);
  return {
    port: num(env.PORT, 8080, 1, 65535),
    publicUrl: text(env.PUBLIC_URL)?.replace(/\/+$/, '') ?? null,
    twilio: {
      accountSid: text(env.TWILIO_ACCOUNT_SID),
      authToken: text(env.TWILIO_AUTH_TOKEN),
      phoneNumber: text(env.TWILIO_PHONE_NUMBER),
    },
    gemini: {
      apiKey: text(env.GEMINI_API_KEY),
      model: text(env.GEMINI_MODEL) ?? 'gemini-flash-lite-latest',
      // 0 turns thinking off for the fastest first word; "none" sends no thinking setting at all.
      thinkingBudget: budget === 'none' ? null : num(budget ?? undefined, 0, 0, 24576),
    },
    dataGovKey: text(env.DATA_GOV_IN_API_KEY),
    databasePath: text(env.DATABASE_PATH) ?? 'data/bhav-bolo.db',
    phoneHashSecret: secret ?? randomBytes(32).toString('hex'),
    phoneHashSecretIsEphemeral: secret === null,
    allowUnsigned: env.ALLOW_UNSIGNED === '1',
    transportRsPerQuintalKm: num(env.TRANSPORT_RS_PER_QUINTAL_KM, 1, 0, 20),
    outboundCallsPerDay: num(env.OUTBOUND_CALLS_PER_DAY, 30, 0, 1000),
    maxCallSeconds: num(env.MAX_CALL_SECONDS, 600, 60, 3600),
  };
}
