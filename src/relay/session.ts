// One phone call over Twilio ConversationRelay. Twilio sends the caller's transcribed speech,
// keypad presses and barge-ins; we stream the agent's words back as they are generated.

import { createHmac } from 'node:crypto';
import { greetingFor, systemPrompt } from '../agent/prompt.js';
import { TOOL_DECLS, runTool, type CallControl, type ToolDeps } from '../agent/tools.js';
import { cropName } from '../data/commodities.js';
import { DTMF_LANG, TEXT, isLang, type LangCode } from '../languages.js';
import type { Content, Llm, Part } from '../llm/types.js';
import type { Callback, CallerProfile, Store } from '../store.js';

export interface RelaySink {
  send(msg: Record<string, unknown>): void;
}

export interface SessionDeps {
  llm: Llm;
  store: Store;
  tools: ToolDeps;
  phoneHashSecret: string;
  maxCallSeconds: number;
  now: () => number;
  log: (event: string, data?: Record<string, unknown>) => void;
  /** How long to let the last words play before hanging up. */
  hangupDelayMs?: (chars: number) => number;
  toolTimeoutMs?: number;
  /** Say a short filler if the model has said nothing after this long (ms). 0 turns it off. Default 1500. */
  fillerAfterMs?: number;
}

const MAX_TOOL_ROUNDS = 4;

export function callerIdFor(phone: string, secret: string): string {
  return createHmac('sha256', secret).update(phone).digest('hex').slice(0, 32);
}

export function isPhoneNumber(v: unknown): v is string {
  return typeof v === 'string' && /^\+[1-9]\d{6,14}$/.test(v);
}

/** Speech must not carry markdown or emoji. */
function speakable(s: string): string {
  return s.replace(/[*#`_~]/g, '').replace(/\p{Extended_Pictographic}/gu, '');
}

interface Turn {
  abort: AbortController;
  spoken: string;
  answer: string;
  heard: string | null;
}

export class CallSession implements CallControl {
  lang: LangCode = 'hi-IN';
  callerId: string | null = null;
  phone: string | null = null;
  profile: CallerProfile | null = null;

  private callSid = 'unknown';
  private direction = 'inbound';
  private callback: Callback | null = null;
  private history: Content[] = [];
  private notes: string[] = [];
  private current: Turn | null = null;
  private queue: Promise<void> = Promise.resolve();
  private cycleOpen = false;
  private replyChars = 0;
  private lastAnswer = '';
  private endReason: string | null = null;
  private ended = false;
  private closed = false;
  private readonly startedAt: number;
  private timers: NodeJS.Timeout[] = [];
  private turns = 0;
  private toolCalls = 0;
  private firstTokenMs: number[] = [];

  constructor(
    private readonly sink: RelaySink,
    private readonly deps: SessionDeps,
  ) {
    this.startedAt = deps.now();
  }

  /** Resolves when all queued turns have finished (tests and shutdown). */
  idle(): Promise<void> {
    return this.queue;
  }

  handle(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      this.deps.log('bad-message', { raw: raw.slice(0, 200) });
      return;
    }
    switch (msg.type) {
      case 'setup':
        this.onSetup(msg);
        break;
      case 'prompt':
        if (msg.last !== false && typeof msg.voicePrompt === 'string') this.onPrompt(msg.voicePrompt);
        break;
      case 'interrupt':
        this.onInterrupt(typeof msg.utteranceUntilInterrupt === 'string' ? msg.utteranceUntilInterrupt : '');
        break;
      case 'dtmf':
        if (typeof msg.digit === 'string') this.onDtmf(msg.digit);
        break;
      case 'error':
        this.deps.log('relay-error', { callSid: this.callSid, description: msg.description });
        break;
      default:
        break;
    }
  }

  // --- CallControl, used by tools ---

  setLanguage(lang: LangCode): void {
    if (lang === this.lang) return;
    this.endCycle();
    this.lang = lang;
    this.sink.send({ type: 'language', ttsLanguage: lang, transcriptionLanguage: lang });
    if (this.profile) {
      this.profile = { ...this.profile, language: lang, updatedAt: this.deps.now() };
      this.deps.store.saveCaller(this.profile);
    }
  }

  requestEnd(reason: string): void {
    this.endReason = reason;
  }

  // --- Twilio events ---

  private onSetup(m: Record<string, unknown>): void {
    this.callSid = typeof m.callSid === 'string' ? m.callSid : 'unknown';
    this.direction = typeof m.direction === 'string' ? m.direction : 'inbound';
    const number = this.direction.startsWith('outbound') ? m.to : m.from;
    if (isPhoneNumber(number)) {
      this.phone = number;
      this.callerId = callerIdFor(number, this.deps.phoneHashSecret);
      this.profile = this.deps.store.getCaller(this.callerId);
    }
    const params = (m.customParameters ?? {}) as Record<string, unknown>;
    this.lang = isLang(params.lang) ? params.lang : (this.profile?.language ?? 'hi-IN');

    const cbId = Number(params.callbackId);
    const cb = Number.isInteger(cbId) ? this.deps.store.getCallback(cbId) : null;
    if (cb && this.callerId && cb.callerId === this.callerId) {
      this.callback = cb;
      this.lang = cb.language;
      this.deps.store.markCallback(cb.id, 'done');
      this.history.push(
        { role: 'user', parts: [{ text: '[callback connected]' }] },
        { role: 'model', parts: [{ text: TEXT[this.lang].callbackGreeting(cropName(cb.commodity, this.lang)) }] },
      );
      this.enqueue(() => this.runTurn(`[The caller answered the callback they booked. Give today's ${cb.commodity} prices for ${cb.district}.]`));
    } else {
      // Twilio already spoke the welcome greeting; keep it in the conversation.
      this.history.push(
        { role: 'user', parts: [{ text: '[call connected]' }] },
        { role: 'model', parts: [{ text: greetingFor(this.profile, this.lang) }] },
      );
    }
    // Timers never keep the process alive on their own; the server does that.
    this.timers.push(setTimeout(() => this.timeUp(), this.deps.maxCallSeconds * 1000).unref());
    this.deps.log('call-start', { callSid: this.callSid, direction: this.direction, lang: this.lang, known: !!this.profile });
  }

  private onPrompt(text: string): void {
    const said = text.trim();
    if (!said || this.ended) return;
    this.current?.abort.abort();
    this.enqueue(() => this.runTurn(said));
  }

  private onInterrupt(heard: string): void {
    this.cycleOpen = false; // Twilio stopped speaking; the next words start a new reply.
    if (this.current) {
      this.current.heard = heard;
      this.current.abort.abort();
      return;
    }
    // The reply was complete but still playing: keep only what the caller heard.
    const last = this.history[this.history.length - 1];
    const part = last?.role === 'model' ? last.parts.find((p) => typeof p.text === 'string' && p.text) : undefined;
    if (part && heard) part.text = `${heard}... [cut off by the caller]`;
  }

  private onDtmf(digit: string): void {
    if (this.ended) return;
    const lang = DTMF_LANG[digit];
    if (lang) {
      this.current?.abort.abort();
      this.enqueue(async () => {
        this.setLanguage(lang);
        this.speakLine(TEXT[lang].switched);
        this.notes.push(`Caller pressed ${digit}: language is now ${TEXT[lang].name}. We said: "${TEXT[lang].switched}"`);
      });
    } else if (digit === '9') {
      this.enqueue(async () => this.speakLine(this.lastAnswer || TEXT[this.lang].nothingToRepeat));
    } else if (digit === '0') {
      this.enqueue(async () => this.speakLine(TEXT[this.lang].help));
    }
  }

  private timeUp(): void {
    if (this.ended) return;
    this.current?.abort.abort();
    this.enqueue(async () => {
      this.speakLine(TEXT[this.lang].timeUp);
      this.finish('time-limit');
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.ended = true;
    this.current?.abort.abort();
    for (const t of this.timers) clearTimeout(t);
    const outcome = this.endReason ?? 'caller-hung-up';
    this.deps.store.logCall({
      callSid: this.callSid,
      direction: this.direction,
      startedAt: this.startedAt,
      endedAt: this.deps.now(),
      language: this.lang,
      turns: this.turns,
      toolCalls: this.toolCalls,
      firstTokenMs: this.firstTokenMs,
      outcome,
    });
    this.deps.log('call-end', { callSid: this.callSid, outcome, turns: this.turns, firstTokenMs: this.firstTokenMs });
  }

  // --- speaking ---

  private say(token: string): void {
    const msg: Record<string, unknown> = { type: 'text', token, last: false };
    if (!this.cycleOpen) {
      msg.lang = this.lang;
      this.cycleOpen = true;
    }
    this.sink.send(msg);
    this.replyChars += token.length;
  }

  private endCycle(): void {
    if (!this.cycleOpen) return;
    this.sink.send({ type: 'text', token: '', last: true });
    this.cycleOpen = false;
  }

  private speakLine(text: string): void {
    this.endCycle();
    this.sink.send({ type: 'text', token: text, last: true, lang: this.lang });
    this.replyChars += text.length;
  }

  // --- turns ---

  private enqueue(fn: () => Promise<void>): void {
    this.queue = this.queue.then(fn).catch((e) => this.deps.log('turn-crash', { callSid: this.callSid, error: String(e) }));
  }

  private async runTurn(userText: string): Promise<void> {
    if (this.ended) return;
    const turn: Turn = { abort: new AbortController(), spoken: '', answer: '', heard: null };
    this.current = turn;
    this.turns++;
    this.replyChars = 0;
    const started = this.deps.now();
    let timed = false;
    const markFirst = () => {
      if (!timed) {
        this.firstTokenMs.push(this.deps.now() - started);
        timed = true;
      }
    };
    const userParts: Part[] = [...this.notes.map((n) => ({ text: `[${n}]` })), { text: userText }];
    this.notes = [];
    const contents: Content[] = [{ role: 'user', parts: userParts }];
    const signal = turn.abort.signal;
    // A slow model start leaves the caller in silence: after a short wait, say a filler once.
    const fillerAfter = this.deps.fillerAfterMs ?? 1500;
    const fillerTimer =
      fillerAfter > 0
        ? setTimeout(() => {
            if (this.ended || signal.aborted || this.current !== turn || turn.spoken || this.cycleOpen) return;
            const filler = TEXT[this.lang].fillerThinking;
            markFirst();
            this.speakLine(filler);
            turn.spoken += `${filler} `;
          }, fillerAfter)
        : null;

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const calls: { name: string; args: Record<string, unknown> }[] = [];
        let modelParts: Part[] = [];
        let roundText = '';
        const request = {
          system: systemPrompt({ lang: this.lang, profile: this.profile, canRemember: !!this.callerId, now: this.deps.now(), callback: this.callback }),
          contents: [...this.history, ...contents],
          tools: TOOL_DECLS,
        };
        for await (const ev of this.deps.llm.stream(request, signal)) {
          signal.throwIfAborted();
          if (ev.type === 'text') {
            const clean = speakable(ev.text);
            if (!clean) continue;
            markFirst();
            roundText += clean;
            turn.spoken += clean;
            turn.answer += clean;
            this.say(clean);
          } else if (ev.type === 'call') {
            calls.push({ name: ev.name, args: ev.args });
          } else {
            modelParts = ev.parts;
          }
        }
        signal.throwIfAborted();
        if (!calls.length && !roundText.trim()) {
          // Silence after a tool result is fine if the caller already heard an answer this turn.
          if (!turn.answer.trim()) throw new Error('model returned no answer');
          contents.push({ role: 'model', parts: modelParts.length ? modelParts : [{ text: '[nothing more to say]' }] });
          break;
        }
        contents.push({ role: 'model', parts: modelParts.length ? modelParts : [{ text: roundText }] });
        if (!calls.length) break;

        // Data lookups can take a moment: say so instead of leaving silence.
        const slow = calls.find((c) => c.name === 'get_mandi_prices' || c.name === 'get_weather');
        if (slow && !turn.spoken) {
          const filler = slow.name === 'get_weather' ? TEXT[this.lang].fillerWeather : TEXT[this.lang].fillerPrices;
          markFirst();
          this.speakLine(filler);
          turn.spoken += `${filler} `;
        } else {
          this.endCycle();
        }
        const responses: Part[] = [];
        for (const c of calls) {
          this.toolCalls++;
          const response = await this.callTool(c.name, c.args, signal);
          responses.push({ functionResponse: { name: c.name, response } });
        }
        signal.throwIfAborted();
        contents.push({ role: 'user', parts: responses });
        // Goodbye already said and end_call made: no further words needed.
        if (this.endReason && turn.answer.trim()) {
          contents.push({ role: 'model', parts: [{ text: '[call ended]' }] });
          break;
        }
        if (round === MAX_TOOL_ROUNDS - 1) throw new Error('too many tool rounds');
      }
      this.endCycle();
      this.history.push(...contents);
      this.lastAnswer = turn.answer.trim();
    } catch (e) {
      if (signal.aborted) {
        const heard = (turn.heard ?? turn.spoken).trim();
        this.history.push(contents[0]!, {
          role: 'model',
          parts: [{ text: heard ? `${heard}... [cut off by the caller]` : '[the caller spoke again before we answered]' }],
        });
      } else {
        this.deps.log('turn-failed', { callSid: this.callSid, error: String(e) });
        const sorry = TEXT[this.lang].trouble;
        this.speakLine(sorry);
        this.history.push(contents[0]!, { role: 'model', parts: [{ text: sorry }] });
      }
    } finally {
      if (fillerTimer) clearTimeout(fillerTimer);
      if (this.current === turn) this.current = null;
    }
    this.trimHistory();
    if (this.endReason && !this.ended) this.finish(this.endReason);
  }

  private async callTool(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>> {
    const timeout = this.deps.toolTimeoutMs ?? 8000;
    try {
      const result = await Promise.race([
        runTool(name, args, this, this.deps.tools),
        new Promise<never>((_, reject) => {
          const t = setTimeout(() => reject(new Error(`${name} timed out`)), timeout);
          signal.addEventListener('abort', () => (clearTimeout(t), reject(signal.reason)), { once: true });
        }),
      ]);
      this.deps.log('tool', { callSid: this.callSid, name, ok: !('error' in result) });
      return result;
    } catch (e) {
      if (signal.aborted) throw e;
      this.deps.log('tool-failed', { callSid: this.callSid, name, error: String(e) });
      return { error: 'the data source is not responding right now' };
    }
  }

  /** Keeps requests small on long calls: the opening plus the last 12 exchanges. */
  private trimHistory(): void {
    const keep = 24;
    if (this.history.length <= keep + 2) return;
    let start = this.history.length - keep;
    // Start on a caller turn that is speech, not a tool response.
    while (start < this.history.length && (this.history[start]!.role !== 'user' || this.history[start]!.parts.some((p) => p.functionResponse))) start++;
    this.history = [...this.history.slice(0, 2), ...this.history.slice(start)];
  }

  private finish(reason: string): void {
    if (this.ended) return;
    this.ended = true;
    this.endReason = reason;
    const delay = this.deps.hangupDelayMs ? this.deps.hangupDelayMs(this.replyChars) : Math.min(15_000, 1500 + this.replyChars * 75);
    this.timers.push(setTimeout(() => this.sink.send({ type: 'end', handoffData: JSON.stringify({ reason }) }), delay).unref());
  }
}
