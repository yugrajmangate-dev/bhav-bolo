# Notes: 4-twilio-voice-ai (Bhav Bolo)

## Rules that shape the build
- Track 1 (Voice AI Agent). Judging, equal weights: technological implementation (real-time speech, interruptions, latency), design (natural call, turn-taking, error handling), impact, innovation (beyond a support bot), presentation (video shows a live call end to end).
- Must give judges a number to call (or an outbound trigger) and keep it working through judging, Feb 4 to 16, 2027.
- Public repo with an open source license visible in About; video under 3 minutes on YouTube; English materials.

## Decisions
- ConversationRelay over Media Streams: Twilio handles STT, TTS and barge-in detection; we handle text. Less latency work, and the judging names it first.
- One runtime dependency (`ws`): Node has a WebSocket client but no server. Signature checks and the Twilio REST call are hand-written (no `twilio` SDK); the signature code is tested against Twilio's documented example.
- Gemini via REST streaming (`streamGenerateContent?alt=sse`), keeping model parts verbatim so thought signatures survive. Thinking budget 0 by default; if a model rejects that setting, the client drops it once and retries.
- Prices are refreshed in the background into SQLite, so calls never wait on data.gov.in; this also builds the history used for trends.
- Trend uses one market's own reports (not a district average), because averages over different market sets mislead.
- Market ranking: modal price minus transport (rupee per quintal per km, default 1) over district-headquarter distances x1.3, radius 250 km by road.
- Fixed lines use plural self-reference (हम, आम्ही) so they fit any voice gender; the prompt asks the model to do the same.
- Caller ids are HMACs of the number; the plain number is stored only for a booked callback.
- Callback cap counts only calls Twilio accepted, so a failed attempt does not block its own retry.

## Protocol facts (from Twilio docs, Dec 2026)
- Twilio to us: setup (callSid, from, to, direction, customParameters), prompt (voicePrompt, lang, last), interrupt (utteranceUntilInterrupt, durationUntilInterruptMs), dtmf (digit), error, info.
- Us to Twilio: text (token, last, lang, interruptible, preemptible), language (ttsLanguage, transcriptionLanguage), end (handoffData), also play, sendDigits, config, hints.
- Per-language defaults: hi-IN ElevenLabs + Deepgram nova-3-general; mr-IN Google mr-IN-Standard-A + Google long; en-IN ElevenLabs + Deepgram. `multi` (auto language detection) needs Deepgram + ElevenLabs and does not cover Marathi, so we switch explicitly.
- The handshake carries X-Twilio-Signature; Twilio suggests trying a trailing slash on the URL for WebSocket handshakes.
- ConversationRelay needs the Predictive and Generative AI/ML Features Addendum accepted in the console.

## Lessons
- Session timers must be unref'd, or the test runner never exits.
- The simulator must read stdin only after the socket opens.

## Hosting risk
- Render free sleeps after 15 minutes idle; a cold start takes longer than Twilio waits. Before judging: keep it awake (scheduled ping) or set the number's fallback URL to a TwiML Bin that asks the caller to call again in a minute. Decide with the entrant.
- Prepared 2026-12-10: `.github/workflows/keep-awake.yml` pings /health every 10 minutes, but only once the repository variable KEEP_AWAKE_URL is set (off by default). One always-on free service uses about 744 of Render's 750 free hours a month. Also set the number's fallback URL to a TwiML Bin as a second layer.
- 2026-12-14: gemini-flash-lite rejects thinkingBudget 0 with only "Request contains an invalid argument", so the client now steps down: budget 0, then thinkingLevel minimal, then no setting.
- 2026-12-14: the ranked markets field is called priceAfterTransport (was netPerQuintal): the model had read out the market price as the price after transport. The prompt also limits the "remember you?" question to once, at the end of the call.
- 2026-12-14: the live API returns only the latest day, so trends need a few days of stored prices; on Render's free plan they reset when the instance restarts.

## Thinking filler (2026-12-17)
Gemini's free tier sometimes takes 5-10 s to send its first word. A timer per turn speaks one short filler after 1.5 s if nothing has been said and no reply is open; it is cleared when the turn ends, and it never fires after a barge-in or hang-up. The filler counts as the turn's first spoken word in `firstTokenMs`, because that metric is about what the caller hears. It is not added to the model's history (only `turn.spoken`), so the model never repeats it.
- 2026-12-26: keep-awake is date-gated instead of variable-gated, so it needs nobody to remember to switch it on. Three free services share one 750-hour workspace (GSTSathi, Trial Room, Bhav Bolo); only one may stay awake around the clock, and only for about two weeks.


## Keep-awake during judging (2026-12-27)
- Seen on gstsathi in December: a sleeping Render free service answered 502 (`x-render-routing: no-deploy`) for minutes while waking, and GitHub ran a `*/10` schedule only about 7 times a day. For a phone line that means the caller hears Twilio's application error.
- Tried and dropped the same day: the server fetching its own public `/health` every 10 minutes. On gstsathi the service still went to sleep about 25 minutes after the last outside request, so Render does not count a service's requests to itself. The code was removed.
- Set up (Dec 27): two cron-job.org jobs call `/health` every 5 minutes in Asia/Kolkata, because one cron line cannot span Jan 26 to Feb 17: "Bhav Bolo keep-awake Jan 26-31 (judges may call)" (`*/5 * 26-31 1 *`, expires Feb 1, 2027) and "Bhav Bolo keep-awake Feb 1-17 (judging)" (`*/5 * 1-17 2 *`, expires Feb 17, 2027 12:00). Coverage starts Jan 26 00:00 IST, 6.5 hours before the deadline; someone may check the number before judging starts on Feb 4. The GitHub workflow (Jan 26 6:30 AM to Feb 17, retries for ~3 minutes) stays as a backup.
- January free hours across the workspace: gstsathi ~186 h, Trial Room ~240 h, Bhav Bolo ~144 h, about 570 of 750. Going over suspends every free service until the next month.

