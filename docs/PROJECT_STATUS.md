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
- Voices and speech models per language (doc defaults used); how `end` interacts with speech still playing (hang-up waits about 75 ms per character).
- Twilio's signature on the WebSocket handshake (code tries with and without a trailing slash, per Twilio's note).

- 2026-12-10: docs/VIDEO_SCRIPT.md (live call end to end, about 2:50, English captions) and docs/SUBMISSION.md (Devpost text) written; claims about Gemini's answers to be checked on the first real calls.

## Next
1. Entrant: Twilio account (twilio.com/try-twilio, no card; phone OTP), then the credit request form https://forms.gle/ovVrkQKSnznaJCSC8 (checked 2026-12-09) before Dec 22. It asks: name as on Devpost and ID, date of birth, Devpost email and profile URL, country, new or current customer, trial or not, Account SID, track, 2-3 sentences on the build, Twilio terms, consent to an ID and face check (Didit), account currency. Code comes by email from credits@devpost.com within 3 business days (none sent Dec 23 to Jan 3). Redeem: Console > Billing > Add more funds > Redeem promo code; this upgrades the account and unlocks ConversationRelay. Code expires Jan 25, 2027, 5 PM PT; charges beyond $25 are the entrant's.
2. Entrant: data.gov.in API key (free sign-up) and the Gemini key (same as GSTSathi is fine).
3. Me: first real Gemini run in the simulator; tune the prompt; then deploy and a real phone call.
4. Demo video under 3 minutes (live call end to end), YouTube; public GitHub repo with the license in About.

- 2026-12-10: Devpost draft "Bhav Bolo" filled (overview, story, 9 tags, repo link; additional info: country, Track 1, new, repo URL, submitter type, testing steps, Twilio products used). Not submitted. Still open: phone number and live demo URL (after Twilio account + Render), YouTube video, optional architecture diagram, eligibility ticks, Twilio affiliation answer, skills survey, final submit.
- 2026-12-10: architecture diagram (docs/media/architecture.png, also in the README) uploaded to the Devpost "Architectural Diagram" field; 3:2 cover (an illustration of a call, captioned as such) and the diagram added to the thumbnail and gallery. Saved, not submitted.
- 2026-12-14: first real Gemini conversations (simulated Hindi calls, sample prices): price, best market and weather questions answered with the right tools. First word 1.2 to 6.7 s (free tier varies). Default model is now gemini-flash-lite-latest. Next: say a short filler when no word has arrived after about 1.5 s, spell numbers as words consistently, test Marathi and English, live prices once DATA_GOV_IN_API_KEY is set.
- 2026-12-14: first run on live prices (data.gov.in key in .env). 341 Maharashtra records for Dec 13; covered rows kept went from 149 to 179 after adding the spellings the live data uses (Chattrapati Sambhajinagar, Amarawati, Lime, Red gram/Arhar/Tur(whole), Paddy(Common)). Per-bunch leafy prices (below 100 rupees) are dropped. A failed refresh retries after 5 minutes. Simulated Hindi, Marathi and English calls on real Gemini gave figures that match the stored data; weather worked in Marathi. First word 1.1 to 10 s: Gemini's free tier itself varied from 0.5 to 8 s on a one-line request. 36 tests pass. Next: a short filler phrase when no word arrives in about 1.5 s; deploy; a real call once the Twilio credit is redeemed (ConversationRelay is not available on trial accounts).
- 2026-12-17: filler for a slow model start: if the caller has heard nothing 1.5 s into a turn, the agent says "जी, एक पल।" / "हो, एक क्षण." / "Okay, one moment." once, then the answer follows as a new reply (`fillerAfterMs`, 0 turns it off). The lookup filler is skipped when this one was already said. 38 tests pass (2 new), typecheck clean. Not yet heard on a real call. Next: Render deploy; real call once the Twilio credit is redeemed (ID check pending with the user).
- 2026-12-21: Twilio account upgraded with promo code DevPostHack26-USD ($25 balance).
- 2026-12-25: buying a number is blocked until the account has a "primary compliance profile" (Twilio console warning on the number search). The entrant fills it in (identity details); then buy a US local number with Voice from the promo credit.
- 2026-12-26: Render Blueprint "bhav-bolo" created (free plan, workspace Garage): live at https://bhav-bolo.onrender.com. Keys left empty, so it runs offline (`/health`: model "offline", sample prices). PUBLIC_URL set to https://bhav-bolo.onrender.com; PHONE_HASH_SECRET generated by Render. The entrant adds in Render > bhav-bolo > Environment: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER (after the compliance profile and the number), GEMINI_API_KEY, DATA_GOV_IN_API_KEY. Then set the number's "A call comes in" webhook to POST https://bhav-bolo.onrender.com/voice/incoming.
- 2026-12-26: keep-awake workflow now switches itself on only during judging (Feb 4, 00:00 to Feb 17, 12:00 IST; Devpost judging Feb 4, 11:30 PM to Feb 17, 6:30 AM IST), so January's free Render hours are not used up. Setting the repo variable KEEP_AWAKE_URL keeps it awake at other times (for the video), deleting it goes back to the window.

- 2026-12-27: GitHub's scheduled keep-awake ran only ~7 times a day in December, and sleeping Render free services answered 502 while waking. Before judging, switch this app to the self-visit keep-awake used in gstsathi (src/server/keepAwake.ts, KEEP_AWAKE_UNTIL in render.yaml) with a start time as well as an end time.
- 2026-12-27: keep-awake done. From the deadline (Jan 26, 6:30 AM IST) to Feb 17, 12:00 IST the server visits its own address every 10 minutes (`src/keepAwake.ts`, KEEP_AWAKE_FROM/UNTIL in render.yaml), so a judge's call never meets a sleeping server. The workflow window now starts Jan 26 too and retries for about 3 minutes while the service wakes. 4 new tests, 42/42 pass, typecheck clean; local run logs the window.
