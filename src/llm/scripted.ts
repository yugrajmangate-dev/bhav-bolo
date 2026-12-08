// Models without a network: ScriptedLlm replays fixed rounds (tests); OfflineLlm answers simple
// price and weather questions by rule, so the whole call flow runs without a Gemini key.

import { setTimeout as delay } from 'node:timers/promises';
import { COMMODITIES } from '../data/commodities.js';
import { DISTRICTS } from '../data/places.js';
import type { Llm, LlmEvent, LlmRequest, Part } from './types.js';

export interface Round {
  text?: string[];
  calls?: { name: string; args?: Record<string, unknown> }[];
  fail?: Error;
  /** Pause before each text chunk, to let tests interrupt mid-answer. */
  waitMs?: number;
}

export class ScriptedLlm implements Llm {
  readonly name = 'scripted';
  readonly requests: LlmRequest[] = [];

  constructor(private readonly rounds: (Round | ((req: LlmRequest) => Round))[]) {}

  async *stream(req: LlmRequest, signal: AbortSignal): AsyncIterable<LlmEvent> {
    this.requests.push(structuredClone(req));
    const next = this.rounds.shift() ?? { text: ['...'] };
    const r = typeof next === 'function' ? next(req) : next;
    if (r.fail) throw r.fail;
    yield* emit(r, signal);
  }
}

async function* emit(r: Round, signal: AbortSignal): AsyncIterable<LlmEvent> {
  const parts: Part[] = [];
  let text = '';
  for (const t of r.text ?? []) {
    if (r.waitMs) await delay(r.waitMs, undefined, { signal });
    signal.throwIfAborted();
    text += t;
    yield { type: 'text', text: t };
  }
  if (text) parts.push({ text });
  for (const c of r.calls ?? []) {
    parts.push({ functionCall: { name: c.name, args: c.args ?? {} } });
    yield { type: 'call', name: c.name, args: c.args ?? {} };
  }
  yield { type: 'done', parts };
}

const GOODBYE = /\b(bye|thank you|thanks|that's all)\b|धन्यवाद|शुक्रिया|बस इतना|बाय/i;
const WEATHER = /weather|rain|मौसम|बारिश|हवामान|पाऊस/i;

/** Rule-based stand-in for Gemini: enough to try the call flow offline, not a real conversation. */
export class OfflineLlm implements Llm {
  readonly name = 'offline';

  async *stream(req: LlmRequest, signal: AbortSignal): AsyncIterable<LlmEvent> {
    const lang = /Reply in (\w+)/.exec(req.system)?.[1] ?? 'Hindi';
    const last = req.contents[req.contents.length - 1];
    const response = last?.parts.find((p) => p.functionResponse)?.functionResponse;
    if (response) {
      yield* emit({ text: [describe(response.name, response.response, lang)] }, signal);
      return;
    }
    const said = last?.parts.map((p) => p.text ?? '').join(' ') ?? '';
    const lower = said.toLowerCase();
    const crop = COMMODITIES.find((c) => [c.key, c.en, c.hi, c.mr].some((n) => lower.includes(n.toLowerCase())));
    const savedDistrict = /district: (\w+)/.exec(req.system)?.[1];
    const district = DISTRICTS.find((d) => lower.includes(d.key) || d.names.some((n) => lower.includes(n.toLowerCase())))?.key ?? savedDistrict;
    if (GOODBYE.test(said)) {
      yield* emit({ text: [lang === 'English' ? 'Thank you for calling. Goodbye!' : 'धन्यवाद! नमस्ते।'], calls: [{ name: 'end_call', args: { reason: 'caller-done' } }] }, signal);
    } else if (WEATHER.test(said) && district) {
      yield* emit({ calls: [{ name: 'get_weather', args: { district } }] }, signal);
    } else if (crop) {
      yield* emit({ calls: [{ name: 'get_mandi_prices', args: { commodity: crop.key, ...(district ? { district } : {}) } }] }, signal);
    } else {
      yield* emit({ text: [lang === 'English' ? 'Which crop, and which district?' : 'किस फ़सल का भाव चाहिए, और कौन सा ज़िला?'] }, signal);
    }
  }
}

function describe(name: string, r: Record<string, unknown>, lang: string): string {
  const en = lang === 'English';
  if (r.error) return en ? 'Sorry, that is not available right now.' : 'माफ़ कीजिए, अभी यह जानकारी नहीं मिल पाई।';
  if (name === 'get_weather') {
    const rain = (r.rainLikelyOn as string[] | undefined)?.length;
    return en ? (rain ? 'Rain is likely in the next three days.' : 'No rain expected for three days.') : rain ? 'अगले तीन दिन में बारिश के आसार हैं।' : 'अगले तीन दिन बारिश की संभावना नहीं है।';
  }
  if (name === 'get_mandi_prices') {
    const best = (r.bestNearby as { market: string; modal: number }[] | undefined)?.[0] ??
      (r.statewide as { top: { market: string; modal: number }[] } | undefined)?.top[0];
    if (!r.found || !best) return en ? 'No recent prices found for that crop.' : 'इस फ़सल के हाल के भाव नहीं मिले।';
    const demo = r.sample ? (en ? ' These are demo prices.' : ' ये डेमो भाव हैं।') : '';
    return en
      ? `${best.market} has the best price, ${best.modal} rupees per quintal.${demo}`
      : `${best.market} में सबसे अच्छा भाव है, ${best.modal} रुपये प्रति क्विंटल।${demo}`;
  }
  return en ? 'Done.' : 'हो गया।';
}
