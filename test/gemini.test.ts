import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GeminiLlm } from '../src/llm/gemini.js';
import { LlmError, type LlmEvent } from '../src/llm/types.js';

function sse(chunks: string[]): Response {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        c.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  );
}

const event = (parts: unknown[]) => `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts } }] })}\r\n\r\n`;

async function collect(it: AsyncIterable<LlmEvent>): Promise<LlmEvent[]> {
  const out: LlmEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

const req = { system: 's', contents: [{ role: 'user' as const, parts: [{ text: 'hi' }] }], tools: [] };

test('streams text as it arrives and keeps function calls with their thought signatures', async () => {
  const whole = event([{ text: 'नमस्ते, ' }]) + event([{ text: 'एक पल।' }]) + event([{ functionCall: { name: 'get_mandi_prices', args: { commodity: 'onion' } }, thoughtSignature: 'SIG' }]);
  // Split mid-event to prove events are reassembled across network chunks.
  const llm = new GeminiLlm({ apiKey: 'k', model: 'm', thinkingBudget: 0, fetchFn: (async () => sse([whole.slice(0, 37), whole.slice(37)])) as typeof fetch });
  const events = await collect(llm.stream(req, new AbortController().signal));
  assert.deepEqual(events.slice(0, 3), [
    { type: 'text', text: 'नमस्ते, ' },
    { type: 'text', text: 'एक पल।' },
    { type: 'call', name: 'get_mandi_prices', args: { commodity: 'onion' } },
  ]);
  const done = events[3] as Extract<LlmEvent, { type: 'done' }>;
  assert.deepEqual(done.parts, [
    { text: 'नमस्ते, एक पल।' },
    { functionCall: { name: 'get_mandi_prices', args: { commodity: 'onion' } }, thoughtSignature: 'SIG' },
  ]);
});

for (const rejection of ['Thinking budget is not supported for this model', 'Request contains an invalid argument.'])
test(`retries a rate limit, then steps down rejected thinking settings (${rejection})`, async () => {
  const bodies: Record<string, unknown>[] = [];
  const responses = [
    new Response('{"error":{"code":429}}', { status: 429 }),
    new Response(JSON.stringify({ error: { message: rejection } }), { status: 400 }),
    new Response(JSON.stringify({ error: { message: 'Thinking level MINIMAL is not supported for this model.' } }), { status: 400 }),
    sse([event([{ text: 'ok' }])]),
  ];
  const llm = new GeminiLlm({
    apiKey: 'k',
    model: 'm',
    thinkingBudget: 0,
    sleep: async () => {},
    fetchFn: (async (_u: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return responses.shift()!;
    }) as typeof fetch,
  });
  const events = await collect(llm.stream(req, new AbortController().signal));
  assert.equal(events[0]?.type === 'text' && events[0].text, 'ok');
  const cfg = (b: Record<string, unknown>) => (b.generationConfig as Record<string, unknown>).thinkingConfig;
  assert.deepEqual(cfg(bodies[0]!), { thinkingBudget: 0 });
  assert.deepEqual(cfg(bodies[1]!), { thinkingBudget: 0 });
  assert.deepEqual(cfg(bodies[2]!), { thinkingLevel: 'minimal' });
  assert.equal(cfg(bodies[3]!), undefined);
});

test('reports other errors without retrying', async () => {
  let n = 0;
  const llm = new GeminiLlm({
    apiKey: 'k',
    model: 'm',
    thinkingBudget: null,
    fetchFn: (async () => (n++, new Response('{"error":{"message":"API key not valid"}}', { status: 403 }))) as typeof fetch,
  });
  await assert.rejects(collect(llm.stream(req, new AbortController().signal)), (e: unknown) => e instanceof LlmError && e.status === 403);
  assert.equal(n, 1);
});
