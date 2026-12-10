# Bhav Bolo

**Mandi prices by phone, in Hindi, Marathi or English.** A farmer in Maharashtra calls a number from any phone and asks, in their own words, "What is the onion price in Lasalgaon today?". Bhav Bolo answers in a few seconds with today's price, the nearby market that pays the most after transport, and whether rain is coming before they take the harvest to market.

Built for the Twilio Voice AI Hackathon (Track 1: The Voice AI Agent) with Twilio ConversationRelay and Gemini.

## Why

Daily prices from every APMC market are published (Agmarknet, on data.gov.in), but they sit on websites and apps. Many farmers have basic phones, read little English, and decide where to sell on a middleman's word. A two-minute phone call in their own language, with the price and the best market after transport costs, is worth real money on every trip.

## What a call sounds like

> **Bhav Bolo:** नमस्ते! भाव बोलो में आपका स्वागत है। ... बताइए, किस फ़सल का भाव चाहिए?
> **Caller:** नाशिक में प्याज़ का भाव क्या है?
> **Bhav Bolo:** एक पल, आज के भाव देख रहे हैं। *(while the data is fetched)*
> **Bhav Bolo:** *(today's price in Lasalgaon, and a better market within reach after transport, from the data)*
> **Caller presses 2:** the call continues in Marathi.
> **Caller:** उद्या पाऊस आहे का? *(will it rain tomorrow?)*
> **Caller:** उद्या सकाळी सात वाजता परत फोन करा. *(call me back tomorrow at 7)* → the agent confirms the time, books it, and calls back with fresh prices.

## Features

- **Natural, real-time speech** over ConversationRelay: answers stream to text-to-speech word by word; a short spoken filler covers data lookups, so there is no dead air.
- **Barge-in**: when the caller interrupts, generation stops at once and the conversation keeps only the words the caller actually heard, so the agent never assumes they heard the rest.
- **Three languages, switchable mid-call**: Hindi, Marathi and English are all declared at call start; the agent switches speech recognition and voice when the caller changes language, or on keypad 1, 2 or 3.
- **Keypad help for basic phones**: 9 repeats the last answer, 0 explains what you can ask.
- **Best market after transport**: ranks markets within about 250 km by price minus an estimated transport cost (configurable per quintal per km), not just by headline price.
- **Weather for farm decisions**: three-day rain, temperature and wind for the district (Open-Meteo).
- **Remembers regulars, with consent**: after a yes, it saves the caller's district, crops and language, and the next call opens with their crop in their language. "Forget me" deletes it.
- **Callbacks**: "call me tomorrow at 7": the agent repeats the time, books it, and places an outbound call with fresh prices at that time.
- **Graceful failure**: data timeouts, model errors and Twilio session errors all end in a spoken, language-appropriate message, never silence.

## How it works

![Bhav Bolo architecture: phone, Twilio ConversationRelay, the Bhav Bolo server (webhooks, call session, tools, SQLite, callback scheduler, price refresh), Gemini, Open-Meteo and data.gov.in](docs/media/architecture.png)

<details><summary>The same flow as a Mermaid diagram</summary>

```mermaid
flowchart LR
  F[Farmer's phone] -->|PSTN call| T[Twilio number]
  T -->|webhook, signed| H[/voice/incoming: TwiML/]
  T <-->|ConversationRelay WebSocket, signed| S[Call session]
  S -->|streamed tokens, language switch, end| T
  S <-->|streaming + function calls| G[Gemini]
  S --> TL[Tools]
  TL --> P[(SQLite: prices, callers, callbacks, call log)]
  TL --> W[Open-Meteo]
  R[Price refresh every 2 h] -->|data.gov.in Agmarknet| P
  C[Callback scheduler] -->|Twilio REST: create call| T
```

</details>

- **Twilio does the audio**: speech-to-text, text-to-speech, barge-in detection and keypad tones. ConversationRelay sends us text events (`setup`, `prompt`, `interrupt`, `dtmf`) and we reply with `text` tokens, `language` switches and `end`.
- **One `CallSession` per call** (`src/relay/session.ts`) runs turns one at a time: it streams Gemini's words out as they arrive, runs function calls (prices, weather, language, memory, callbacks, hang-up), and keeps the conversation in Gemini's format, including thought signatures.
- **The model chooses, the code decides.** Every tool argument is validated (crop and district are enums, callback times must be 06:00 to 20:59 India time and within 7 days). Prices and forecasts come only from tools; the prompt forbids inventing figures and says when data is a day old or sample data.
- **Calls never wait on data.gov.in**: prices are downloaded in the background every two hours and stored, so a lookup is a local query.
- **Latency**: thinking is off by default for the fastest first word; the first-word time of every turn is logged and summarised at `/health`.

## Security and privacy

- Every webhook and the WebSocket handshake must carry a valid `X-Twilio-Signature` (HMAC-SHA1 with the account Auth Token, checked in constant time; tested against Twilio's documented example).
- Phone numbers are not stored for profiles: callers are identified by an HMAC of the number. A number is kept only for a booked callback, and erased within a week of booking once the callback is over.
- A callback can only call the number that booked it, taken from the phone network, never from what was said, so the agent cannot be talked into calling someone else. Callers with hidden numbers cannot book callbacks.
- Limits: 3 pending callbacks per caller, a daily cap on outbound calls, 20 simultaneous calls, 10 minutes per call.
- Logs carry Call SIDs, not phone numbers or transcripts.

## Run it locally (no Twilio account needed)

Needs Node 24 or newer.

```bash
npm install
npm test                                  # 34 tests
cp .env.example .env                      # optionally add GEMINI_API_KEY and DATA_GOV_IN_API_KEY
ALLOW_UNSIGNED=1 npm run dev              # server on :8080
npm run call                              # in a second terminal: talk to it as Twilio would
```

In the simulator, type what the caller says; `/dtmf 2` presses a key, `/interrupt <words>` simulates a barge-in. Without a Gemini key a small rule-based model answers; without a data.gov.in key the prices are clearly marked sample prices.

## Deploy and connect a phone number

1. Deploy (for example `render.yaml` on Render) and set `PUBLIC_URL`, the Twilio credentials, `GEMINI_API_KEY`, `DATA_GOV_IN_API_KEY` and `PHONE_HASH_SECRET`.
2. In the Twilio Console, accept the Predictive and Generative AI/ML Features Addendum (Voice > Settings), which ConversationRelay requires.
3. On the phone number, set "A call comes in" to Webhook, `POST https://<your app>/voice/incoming`.
4. Call the number.

## Configuration

See [.env.example](.env.example). Voices and speech models per language can be changed without code (`VOICE_HI`, `TTS_PROVIDER_MR`, `STT_MODEL_EN`, ...). The defaults are the per-language defaults in Twilio's ConversationRelay documentation.

## Layout

| Path | What |
|---|---|
| `src/relay/session.ts` | The call: ConversationRelay events, streaming, barge-in, keypad, tools, hang-up |
| `src/agent/` | System prompt, greeting, tool declarations and their checks |
| `src/llm/` | Streaming Gemini client with retries; scripted and offline models |
| `src/data/` | Prices (data.gov.in, ranking after transport), weather, districts, crops, sample data |
| `src/twilio/` | Signature checks, TwiML, the REST call for callbacks |
| `src/server.ts`, `src/main.ts` | Webhooks, WebSocket, scheduler and refresh wiring |
| `scripts/simulate-call.ts` | Terminal phone for local testing |

## Limits

- Prices cover Maharashtra and 30 common crops; distances are between district headquarters, so they are estimates.
- Transport cost is a single configurable rate; market fees and commission are not included (the agent says so).
- Agmarknet data depends on markets reporting; some markets skip days, and the agent says which day a price is from.
- On a free host the SQLite file is not durable across redeploys.

## Data and credits

- Market prices: Agmarknet daily prices via [data.gov.in](https://data.gov.in), Government Open Data License - India.
- Weather: [Open-Meteo](https://open-meteo.com), CC BY 4.0.

## License

MIT, see [LICENSE](LICENSE).
