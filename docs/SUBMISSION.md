# Devpost submission draft (Twilio Voice AI Hackathon)

Fields still open: phone number to call, YouTube link, final review by the entrant. Server: https://bhav-bolo.onrender.com (health at /health); repository: https://github.com/yugrajmangate-dev/bhav-bolo. Check every claim about Gemini's answers against the first real calls.

- **Project name:** Bhav Bolo
- **Tagline:** Mandi prices by phone, in Hindi, Marathi or English: today's price, the market that pays most after transport, and the rain forecast, in one call.
- **Track:** Track 1, The Voice AI Agent
- **Built with:** twilio, conversationrelay, gemini, typescript, node.js, sqlite, websockets, data.gov.in, open-meteo, render

## Inspiration
Every APMC market in India reports its daily prices, and the data is published on data.gov.in. But it sits on websites and apps, in English. Many farmers have basic phones, read little English, and decide where to sell on a middleman's word. A two-minute call in their own language, with today's price and the market that pays most after transport, is worth real money on every trip to the market.

## What it does
A farmer calls a normal phone number and asks in their own words, for example "What is the onion price in Lasalgaon today?".
- **Prices:** today's price in their markets, the trend over the last days, and the nearby market that pays the most after an estimated transport cost.
- **Weather:** three-day rain chance, temperature and wind for their district, for harvest and market trips.
- **Three languages, switchable mid-call:** Hindi, Marathi and English, by asking or with keypad 1, 2 or 3.
- **Keypad help for basic phones:** 9 repeats the last answer, 0 explains what you can ask.
- **Remembers regulars, with consent:** district, crops and language, so the next call opens with their crop. "Forget me" deletes it.
- **Callbacks:** "call me back tomorrow at 7": it repeats the time, books it, and calls back with fresh prices.
- **Never silent:** data timeouts, model errors and Twilio errors end in a spoken message in the caller's language.

## How we built it
- **Twilio ConversationRelay** handles speech-to-text, text-to-speech, voices per language and barge-in detection. Our Node server receives text events over a signed WebSocket and replies with streamed text tokens, language switches and the end of the call.
- **Streaming end to end:** Gemini's words go to text-to-speech as they arrive; a short spoken filler covers data lookups, and another covers a slow model start (nothing heard after 1.5 s), so there is no dead air.
- **Barge-in done properly:** when the caller interrupts, generation stops at once and the conversation keeps only the words the caller actually heard, so the agent never assumes they heard the rest.
- **Tools with checks:** Gemini calls functions for prices, weather, language, memory, callbacks and hang-up. Crops and districts are enums; callback times must be 6 AM to 9 PM India time and within 7 days; everything is validated in code.
- **Data that never makes a caller wait:** prices are downloaded from data.gov.in every two hours into SQLite; a lookup is a local query. Markets are ranked by price minus transport over road-distance estimates within about 250 km.
- **Security and privacy:** every webhook and the WebSocket handshake must carry a valid Twilio signature; callers are identified by a keyed hash of their number; a callback can only call the number that booked it, taken from the phone network; logs carry call IDs, never numbers or transcripts.
- **Tested without a phone:** a terminal simulator speaks the ConversationRelay protocol, and 34 automated tests cover streaming, interruptions, keypad, language switching, tools, callbacks and signatures.

## Challenges we ran into
- Interruptions: keeping the model's memory honest when the caller cuts it off mid-sentence.
- Marathi: automatic language detection does not cover it, so the agent switches speech recognition and voice explicitly.
- Fair market comparison: averaging different sets of markets gave misleading trends, so trends use one market's own history.
- Callbacks you can't abuse: the number comes from the phone network, never from what was said.

## Accomplishments that we're proud of
A real phone agent that a farmer with a basic phone can use in Marathi, that handles interruptions and keypad presses gracefully, and that never invents a price: every figure comes from a tool.

## What we learned
Voice is unforgiving: latency, silence and a wrong assumption about what the caller heard matter more than clever answers. Design every turn for the moment the caller interrupts.

## What's next
More states and crops, market fees and commission in the comparison, SMS price alerts after a call, and an Indian phone number so calls cost farmers nothing extra.

## Try it
Call **[number]**. Ask for a crop price in a Maharashtra district, press 2 for Marathi, ask about rain, or ask it to call you back.
