// The agent's tools. Every argument from the model is checked here before it touches data:
// the model chooses which tool to call, the code decides what is allowed.

import { COMMODITY_KEYS, commodityByKey } from '../data/commodities.js';
import { DISTRICT_KEYS, districtByKey } from '../data/places.js';
import { answerPrices, type PriceAnswer, type PriceQuery } from '../data/prices.js';
import { sampleRows } from '../data/sample.js';
import type { WeatherAnswer } from '../data/weather.js';
import { LANG_CODES, isLang, type LangCode } from '../languages.js';
import type { CallerProfile, Store } from '../store.js';
import type { ToolDecl } from '../llm/types.js';
import { istClock } from './prompt.js';

export const TOOL_DECLS: ToolDecl[] = [
  {
    name: 'get_mandi_prices',
    description:
      'Latest mandi prices for a crop in Maharashtra, in rupees per quintal. With a district: the markets in that district and the best markets within about 250 km by road, ranked by price after estimated transport. Without a district: the highest-paying markets in the state. Includes a short trend when earlier days are stored.',
    parameters: {
      type: 'OBJECT',
      properties: {
        commodity: { type: 'STRING', enum: COMMODITY_KEYS, description: 'The crop, mapped from what the caller said in any language.' },
        district: { type: 'STRING', enum: DISTRICT_KEYS, description: "The caller's district in Maharashtra, if known." },
        market: { type: 'STRING', description: 'A specific market (APMC) the caller asked about, in Latin letters, e.g. Lasalgaon.' },
      },
      required: ['commodity'],
    },
  },
  {
    name: 'get_weather',
    description: 'Daily weather for the next one to three days at the district headquarters: rain in mm, chance of rain, temperatures and wind.',
    parameters: {
      type: 'OBJECT',
      properties: {
        district: { type: 'STRING', enum: DISTRICT_KEYS },
        days: { type: 'INTEGER', description: '1 to 3, default 3.' },
      },
      required: ['district'],
    },
  },
  {
    name: 'set_language',
    description: 'Switch speech recognition and the voice to another language when the caller speaks it or asks for it.',
    parameters: { type: 'OBJECT', properties: { language: { type: 'STRING', enum: [...LANG_CODES] } }, required: ['language'] },
  },
  {
    name: 'remember_caller',
    description: "Save the caller's district and crops for future calls. Only after the caller clearly agreed.",
    parameters: {
      type: 'OBJECT',
      properties: {
        district: { type: 'STRING', enum: DISTRICT_KEYS },
        crops: { type: 'ARRAY', items: { type: 'STRING', enum: COMMODITY_KEYS } },
      },
    },
  },
  { name: 'forget_caller', description: 'Delete everything saved about this caller, including callbacks not yet made.' },
  {
    name: 'schedule_callback',
    description: 'Book a call back to this caller with fresh prices. Only after the caller confirmed the day and time.',
    parameters: {
      type: 'OBJECT',
      properties: {
        date: { type: 'STRING', description: 'Day in India, YYYY-MM-DD.' },
        time: { type: 'STRING', description: 'Time in India, 24-hour HH:MM, between 06:00 and 20:59.' },
        commodity: { type: 'STRING', enum: COMMODITY_KEYS },
        district: { type: 'STRING', enum: DISTRICT_KEYS },
      },
      required: ['date', 'time', 'commodity', 'district'],
    },
  },
  {
    name: 'end_call',
    description: 'Hang up after the goodbye has been said.',
    parameters: { type: 'OBJECT', properties: { reason: { type: 'STRING' } } },
  },
];

/** What a tool may do to the call it runs in. */
export interface CallControl {
  readonly lang: LangCode;
  readonly callerId: string | null;
  readonly phone: string | null;
  profile: CallerProfile | null;
  setLanguage(lang: LangCode): void;
  requestEnd(reason: string): void;
}

export interface ToolDeps {
  store: Store;
  weather: { forecast(district: string, days?: number): Promise<WeatherAnswer> };
  sampleMode: boolean;
  transportRsPerQuintalKm: number;
  now: () => number;
  maxPendingCallbacks?: number;
}

type Result = Record<string, unknown>;

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

export function prices(deps: ToolDeps, q: PriceQuery): PriceAnswer {
  const { date } = istClock(deps.now());
  const since = new Date(Date.parse(date) - 10 * 86_400_000).toISOString().slice(0, 10);
  const rows = deps.sampleMode ? sampleRows(date) : deps.store.pricesFor(q.commodity, since);
  return answerPrices(rows, q, { today: date, transportRsPerQuintalKm: deps.transportRsPerQuintalKm, sample: deps.sampleMode });
}

export async function runTool(name: string, args: Record<string, unknown>, call: CallControl, deps: ToolDeps): Promise<Result> {
  switch (name) {
    case 'get_mandi_prices': {
      const commodity = str(args.commodity);
      if (!commodity || !commodityByKey(commodity)) return { error: 'unknown crop', knownCrops: COMMODITY_KEYS };
      const district = str(args.district);
      if (district && !districtByKey(district)) return { error: 'unknown district', knownDistricts: DISTRICT_KEYS };
      return { ...prices(deps, { commodity, district, market: str(args.market) }) };
    }
    case 'get_weather': {
      const district = str(args.district);
      if (!district || !districtByKey(district)) return { error: 'unknown district', knownDistricts: DISTRICT_KEYS };
      const days = Number(args.days ?? 3);
      return { ...(await deps.weather.forecast(district, Number.isFinite(days) ? days : 3)) };
    }
    case 'set_language': {
      if (!isLang(args.language)) return { error: 'supported languages are hi-IN, mr-IN and en-IN' };
      call.setLanguage(args.language);
      return { ok: true, language: args.language };
    }
    case 'remember_caller': {
      if (!call.callerId) return { error: 'caller number is hidden; nothing can be saved' };
      const district = str(args.district);
      const crops = Array.isArray(args.crops) ? args.crops.filter((c): c is string => typeof c === 'string' && !!commodityByKey(c)) : [];
      const profile: CallerProfile = {
        id: call.callerId,
        language: call.lang,
        district: district && districtByKey(district) ? district : (call.profile?.district ?? null),
        crops: crops.length ? [...new Set(crops)].slice(0, 5) : (call.profile?.crops ?? []),
        updatedAt: deps.now(),
      };
      deps.store.saveCaller(profile);
      call.profile = profile;
      return { ok: true, saved: { district: profile.district, crops: profile.crops } };
    }
    case 'forget_caller': {
      if (call.callerId) deps.store.forgetCaller(call.callerId);
      call.profile = null;
      return { ok: true };
    }
    case 'schedule_callback':
      return scheduleCallback(args, call, deps);
    case 'end_call':
      call.requestEnd(str(args.reason) ?? 'caller-done');
      return { ok: true };
    default:
      return { error: `unknown tool ${name}` };
  }
}

function scheduleCallback(args: Record<string, unknown>, call: CallControl, deps: ToolDeps): Result {
  // The number always comes from the phone network, never from what was said on the call.
  if (!call.callerId || !call.phone) return { error: 'caller number is hidden; a callback cannot be booked' };
  const date = str(args.date) ?? '';
  const time = str(args.time) ?? '';
  const commodity = str(args.commodity) ?? '';
  const district = str(args.district) ?? '';
  if (!commodityByKey(commodity) || !districtByKey(district)) return { error: 'unknown crop or district' };
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !m) return { error: 'date must be YYYY-MM-DD and time HH:MM' };
  const hour = Number(m[1]);
  if (hour < 6 || hour > 20) return { error: 'callbacks are made between 06:00 and 20:59 India time' };
  const due = Date.parse(`${date}T${m[1]!.padStart(2, '0')}:${m[2]}:00+05:30`);
  const now = deps.now();
  if (!Number.isFinite(due) || due < now + 2 * 60_000) return { error: 'that time has passed or is too soon; choose a later time' };
  if (due > now + 7 * 86_400_000) return { error: 'callbacks can be booked up to 7 days ahead' };
  const pending = deps.store.pendingCallbacksFor(call.callerId);
  if (pending.length >= (deps.maxPendingCallbacks ?? 3)) return { error: 'this caller already has the maximum of 3 callbacks booked' };
  const id = deps.store.addCallback({ phone: call.phone, callerId: call.callerId, dueAt: due, language: call.lang, commodity, district, createdAt: now });
  return { ok: true, callbackId: id, when: `${date} ${m[1]!.padStart(2, '0')}:${m[2]} India time` };
}
