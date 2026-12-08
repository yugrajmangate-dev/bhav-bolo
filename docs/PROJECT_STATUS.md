# Status: 4-twilio-voice-ai (Bhav Bolo)

## Done
- 2026-12-07: folder, brief and plan created; registration (user ticked the agreements and registered).
- 2026-12-08: rules checked: submission period started Dec 1, so building now counts. Trial accounts cannot use ConversationRelay; a free $25 promo code is needed (request form, by Jan 22; not processed Dec 23 to Jan 4).
- 2026-12-08: built the voice agent without a Twilio account:
  - ConversationRelay WebSocket session: streaming tokens, barge-in handling (keeps only what was heard), keypad (1/2/3 language, 9 repeat, 0 help), language switching by the model, filler during lookups, hang-up after the goodbye, call time limit, error lines in each language.
  - Gemini streaming client with function calling, quick retries, thinking off by default.
  - Tools: mandi prices (data.gov.in refresh into SQLite, best market after transport, trend), weather (Open-Meteo), remember/forget caller (HMAC ids), callbacks (validated times, own number only, scheduler with daily cap), end call.
  - Webhooks with X-Twilio-Signature checks (POST and WebSocket handshake), TwiML with hi-IN, mr-IN, en-IN declared, fallback Say on session failure, /health with first-word latency.
  - Terminal simulator; README, .env.example, render.yaml, MIT license.
- 2026-12-08: checks: 34 tests pass, typecheck clean, build OK; local end-to-end call through the simulator (prices, keypad switch, repeat, live weather, goodbye and end).

## Not verified yet (needs keys or a real call)
- Real Gemini behaviour (prompt, tool choice, Hindi and Marathi wording, function-call schema with enums).
- data.gov.in field names and filter spelling on the live API (code accepts both known spellings).
- Voices and speech models per language (doc defaults used); how `end` interacts with speech still playing (hang-up waits about 75 ms per character).
- Twilio's signature on the WebSocket handshake (code tries with and without a trailing slash, per Twilio's note).

## Next
1. Entrant: Twilio account (phone OTP), then the promo code request form before Dec 22 (the form needs the entrant's details; I can prefill with OK). Upgrading the trial to apply the code may ask for a card: decide then.
2. Entrant: data.gov.in API key (free sign-up) and the Gemini key (same as GSTSathi is fine).
3. Me: first real Gemini run in the simulator; tune the prompt; then deploy and a real phone call.
4. Demo video under 3 minutes (live call end to end), YouTube; public GitHub repo with the license in About.
