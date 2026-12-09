# Demo video script (under 3 minutes)

Track 1 judging asks for a live call end to end. Record the call for real on the deployed number, phone on speaker, with the server log in a terminal beside it. The call is in Hindi and Marathi, so add English captions for every line spoken on the call. Narration is in quotes; say it in your own words.

Before recording: server deployed and awake, live prices loaded (`/health` shows the price count and date), a test caller profile deleted ("forget me") so the call starts as a new caller, captions prepared from the dry run.

| Time | Screen | Audio |
|---|---|---|
| 0:00–0:15 | Title card "Bhav Bolo: mandi prices by phone", then a photo or clip of a market yard (own footage or a free-licence clip) | "A farmer in Maharashtra decides where to sell on a middleman's word. The real prices are published every day, but on websites. Bhav Bolo puts them one phone call away, in Hindi, Marathi or English." |
| 0:15–0:40 | Phone dialling the number; terminal shows the webhook, the signed WebSocket and the setup event | Live: the Hindi greeting. Caller: "नाशिक में प्याज़ का भाव क्या है?" Agent: the filler line, then today's Lasalgaon price and the better market after transport. Caption both. |
| 0:40–0:55 | Terminal shows `interrupt` and the turn being cut | Caller interrupts mid-answer: "रुको, सोयाबीन का भाव बताओ". The agent stops at once and answers for soybean. Narration over the log: "Barge-in: generation stops, and the agent remembers only what the caller actually heard." |
| 0:55–1:15 | Caller presses 2; terminal shows the `language` message | The call continues in Marathi. Caller: "उद्या पाऊस आहे का?" Agent: rain chance and temperature for the district from the forecast. |
| 1:15–1:35 | | Caller: "माझं नाव लक्षात ठेवा" (remember me). The agent asks for consent, saves district, crops and language. Caller: "दोन मिनिटांनी परत फोन करा" (call me back in two minutes). The agent repeats the time, books it, says goodbye and hangs up. |
| 1:35–1:55 | Phone rings: the callback | The agent opens in Marathi with the caller's crop and fresh prices. Narration: "It called back at the booked time, to the number that booked it, never to a number someone says." |
| 1:55–2:30 | Architecture diagram from the README, then the code layout | "Twilio ConversationRelay handles speech, voices and interruptions. Our Node server streams Gemini's words straight into text-to-speech, so the caller hears the answer while it is still being written. Gemini calls tools for prices, weather, language, memory and callbacks; every argument is checked in code. Prices are downloaded from data.gov.in in the background, so a call never waits on a government website." |
| 2:30–2:50 | README security section, then the phone number on screen | "Every webhook and the WebSocket are signature-checked. Callers are stored as a hash, not a number. Call it yourself: this number works through judging." |

Total: about 2:50. Keep the cut under 3:00; trim the architecture part first if needed.

## Notes
- Show the Twilio Console phone number page for a second (webhook URL set), so judges see it is a real Twilio call.
- If the live price for onion is missing that day, ask for another crop that has today's data; never edit prices for the video.
- Measure first-word latency on the dry run (`/health` shows p50 and p90); quote the real figure in the narration only if it is good.
- The callback must be booked at least 2 minutes ahead (the agent refuses sooner).
