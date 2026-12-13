// Streaming Gemini client with function calling. Words are yielded as they arrive so the caller
// hears the start of an answer while the rest is still being written.

import { LlmError, type Llm, type LlmEvent, type LlmRequest, type Part } from './types.js';

export interface GeminiOptions {
  apiKey: string;
  model: string;
  /** 0 = no thinking (fastest first word); null = leave the model's default. */
  thinkingBudget: number | null;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

export class GeminiLlm implements Llm {
  readonly name: string;
  /** Thinking settings to try, in order; a model that rejects one moves on to the next. null = send none. */
  private thinking: (Record<string, unknown> | null)[];
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly o: GeminiOptions) {
    this.name = `gemini:${o.model}`;
    this.thinking = o.thinkingBudget === null ? [null] : [{ thinkingBudget: o.thinkingBudget }, ...(o.thinkingBudget === 0 ? [{ thinkingLevel: 'minimal' }] : []), null];
    this.fetchFn = o.fetchFn ?? fetch;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private body(req: LlmRequest): unknown {
    return {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: req.contents,
      ...(req.tools.length ? { tools: [{ functionDeclarations: req.tools }] } : {}),
      generationConfig: {
        maxOutputTokens: 1024,
        ...(this.thinking[0] ? { thinkingConfig: this.thinking[0] } : {}),
      },
    };
  }

  /** Opens the stream. Retries rate limits, server errors and network errors twice, quickly: a caller is waiting. */
  private async open(req: LlmRequest, signal: AbortSignal): Promise<Response> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.o.model}:streamGenerateContent?alt=sse`;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchFn(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.o.apiKey },
          body: JSON.stringify(this.body(req)),
          signal: AbortSignal.any([signal, AbortSignal.timeout(this.o.timeoutMs ?? 15_000)]),
        });
      } catch (e) {
        if (signal.aborted) throw e;
        if (attempt < 2) {
          await this.sleep(300 * (attempt + 1));
          continue;
        }
        throw new LlmError(`Gemini unreachable: ${(e as Error).message}`, 0);
      }
      if (res.ok && res.body) return res;
      const detail = await res.text().catch(() => '');
      // Some models reject the thinking setting, some with only "invalid argument"; ask again with the next one.
      if (res.status === 400 && this.thinking[0] && /thinking|invalid argument/i.test(detail)) {
        this.thinking.shift();
        attempt--;
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 2) {
        await this.sleep(400 * 2 ** attempt);
        continue;
      }
      throw new LlmError(`Gemini ${res.status}: ${detail.slice(0, 300)}`, res.status);
    }
  }

  async *stream(req: LlmRequest, signal: AbortSignal): AsyncIterable<LlmEvent> {
    const res = await this.open(req, signal);
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    const parts: Part[] = [];
    let buf = '';

    const handle = function* (event: string): Generator<LlmEvent> {
      const data = event
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (!data) return;
      const json = JSON.parse(data) as {
        error?: { code?: number; message?: string };
        candidates?: { content?: { parts?: Part[] } }[];
      };
      if (json.error) throw new LlmError(`Gemini stream error: ${json.error.message ?? ''}`, json.error.code ?? 500);
      for (const p of json.candidates?.[0]?.content?.parts ?? []) {
        if (p.thought) continue;
        if (p.functionCall) {
          parts.push(p);
          yield { type: 'call', name: p.functionCall.name, args: p.functionCall.args ?? {} };
        } else if (typeof p.text === 'string') {
          const last = parts[parts.length - 1];
          if (last && typeof last.text === 'string') {
            last.text += p.text;
            if (p.thoughtSignature) last.thoughtSignature = p.thoughtSignature;
          } else {
            parts.push({ ...p });
          }
          if (p.text) yield { type: 'text', text: p.text };
        } else if (p.thoughtSignature) {
          parts.push(p);
        }
      }
    };

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      for (let m = /\r?\n\r?\n/.exec(buf); m; m = /\r?\n\r?\n/.exec(buf)) {
        const event = buf.slice(0, m.index);
        buf = buf.slice(m.index + m[0].length);
        yield* handle(event);
      }
    }
    if (buf.trim()) yield* handle(buf);
    yield { type: 'done', parts: parts.filter((p) => p.functionCall || p.thoughtSignature || p.text) };
  }
}
