import { LANG_CODES, speechSettings, type LangCode } from '../languages.js';

export function xmlEscape(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}

function attrs(a: Record<string, string | undefined>): string {
  return Object.entries(a)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => ` ${k}="${xmlEscape(v!)}"`)
    .join('');
}

// Words speech recognition should expect: crop names as farmers say them and the big markets.
const HINTS = 'mandi,quintal,APMC,kanda,soybean,kapus,tur,harbhara,Lasalgaon,Pimpalgaon,Latur,Udgir,Solapur,Akola,Amravati,Jalna,Nashik,Pune';

export interface RelayOptions {
  wsUrl: string;
  actionUrl: string;
  lang: LangCode;
  greeting?: string;
  parameters?: Record<string, string>;
  env?: NodeJS.ProcessEnv;
}

/** Connects the call to our WebSocket, with all three languages declared so we can switch mid-call. */
export function relayTwiml(o: RelayOptions): string {
  const active = speechSettings(o.lang, o.env);
  const languages = LANG_CODES.map((code) => `      <Language${attrs({ code, ...speechSettings(code, o.env) })}/>`).join('\n');
  const params = Object.entries(o.parameters ?? {})
    .map(([name, value]) => `      <Parameter${attrs({ name, value })}/>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect${attrs({ action: o.actionUrl })}>
    <ConversationRelay${attrs({
      url: o.wsUrl,
      language: o.lang,
      ...active,
      welcomeGreeting: o.greeting,
      welcomeGreetingInterruptible: 'any',
      interruptible: 'any',
      dtmfDetection: 'true',
      hints: HINTS,
    })}>
${languages}${params ? `\n${params}` : ''}
    </ConversationRelay>
  </Connect>
</Response>`;
}

// Google Standard voices for <Say>, which Twilio uses only when our WebSocket has failed.
const SAY_VOICE: Record<LangCode, string> = {
  'hi-IN': 'Google.hi-IN-Standard-A',
  'mr-IN': 'Google.mr-IN-Standard-A',
  'en-IN': 'Google.en-IN-Standard-A',
};

export function sayAndHangup(lang: LangCode, text: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say${attrs({ language: lang, voice: SAY_VOICE[lang] })}>${xmlEscape(text)}</Say>
  <Hangup/>
</Response>`;
}

export const HANGUP = '<?xml version="1.0" encoding="UTF-8"?>\n<Response><Hangup/></Response>';
