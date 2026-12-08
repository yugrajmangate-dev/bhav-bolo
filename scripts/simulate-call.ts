// Talk to the agent from the terminal, as Twilio would: connects to the local /relay WebSocket,
// sends setup, then one prompt per line you type. Needs the server running with ALLOW_UNSIGNED=1.
//
//   npm run call                      # new caller
//   npm run call -- +919800000001     # pretend to be this number (profile and callbacks work)
//
// Lines starting with "/" are phone events: /dtmf 2, /interrupt <words heard>, /quit.

import { createInterface } from 'node:readline';

const port = process.env.PORT ?? '8080';
const from = process.argv[2] ?? '+919800000001';
const ws = new WebSocket(`ws://localhost:${port}/relay`);
let line = '';

ws.addEventListener('open', () => {
  ws.send(JSON.stringify({
    type: 'setup', sessionId: 'VXsim', callSid: `CAsim${Date.now()}`, from, to: '+15550000000',
    direction: 'inbound', callType: 'PSTN', customParameters: {},
  }));
  console.log(`Connected as ${from}. Type what the caller says.`);
  prompt();
  listen();
});

ws.addEventListener('message', (e) => {
  const m = JSON.parse(String(e.data)) as Record<string, unknown>;
  if (m.type === 'text') {
    line += String(m.token);
    if (m.last) {
      if (line.trim()) console.log(`  agent: ${line.trim()}`);
      line = '';
    }
  } else {
    console.log(`  [${m.type}] ${JSON.stringify(m)}`);
    if (m.type === 'end') process.exit(0);
  }
});
ws.addEventListener('close', () => process.exit(0));
ws.addEventListener('error', () => {
  console.error(`Could not connect to ws://localhost:${port}/relay. Start the server with ALLOW_UNSIGNED=1 npm run dev.`);
  process.exit(1);
});

function prompt(): void {
  process.stdout.write('> ');
}

// Read input only once connected, so piped lines are not sent too early.
function listen(): void {
  createInterface({ input: process.stdin }).on('line', (input) => {
  const text = input.trim();
  if (text === '/quit') process.exit(0);
  else if (text.startsWith('/dtmf ')) ws.send(JSON.stringify({ type: 'dtmf', digit: text.slice(6, 7) }));
  else if (text.startsWith('/interrupt')) ws.send(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: text.slice(11), durationUntilInterruptMs: 500 }));
  else if (text) ws.send(JSON.stringify({ type: 'prompt', voicePrompt: text, lang: 'hi-IN', last: true }));
  setTimeout(prompt, 50);
  });
}
