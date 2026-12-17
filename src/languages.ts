// The three languages the hotline speaks, with the speech settings and fixed lines for each.
// Voice and speech-model values are the per-language defaults listed in Twilio's
// ConversationRelay voice-configuration docs; override them with env vars after listening.

export type LangCode = 'hi-IN' | 'mr-IN' | 'en-IN';
export const LANG_CODES: readonly LangCode[] = ['hi-IN', 'mr-IN', 'en-IN'];

export interface SpeechSettings {
  ttsProvider: string;
  voice: string;
  transcriptionProvider: string;
  speechModel: string;
}

export interface LanguageText {
  name: string;
  greetingNew: string;
  greetingKnown: (crop: string | null) => string;
  callbackGreeting: (crop: string) => string;
  switched: string;
  fillerPrices: string;
  fillerWeather: string;
  /** Said when the model has not started answering after a short wait. */
  fillerThinking: string;
  help: string;
  trouble: string;
  /** Spoken by Twilio itself if our WebSocket fails. */
  failed: string;
  timeUp: string;
  nothingToRepeat: string;
}

export function isLang(v: unknown): v is LangCode {
  return typeof v === 'string' && (LANG_CODES as readonly string[]).includes(v);
}

export function speechSettings(lang: LangCode, env: NodeJS.ProcessEnv = process.env): SpeechSettings {
  const key = lang.slice(0, 2).toUpperCase();
  const base: Record<LangCode, SpeechSettings> = {
    'hi-IN': { ttsProvider: 'ElevenLabs', voice: 'IvLWq57RKibBrqZGpQrC', transcriptionProvider: 'Deepgram', speechModel: 'nova-3-general' },
    'mr-IN': { ttsProvider: 'Google', voice: 'mr-IN-Standard-A', transcriptionProvider: 'Google', speechModel: 'long' },
    'en-IN': { ttsProvider: 'ElevenLabs', voice: 'mCQMfsqGDT6IDkEKR20a', transcriptionProvider: 'Deepgram', speechModel: 'nova-3-general' },
  };
  const s = base[lang];
  return {
    ttsProvider: env[`TTS_PROVIDER_${key}`]?.trim() || s.ttsProvider,
    voice: env[`VOICE_${key}`]?.trim() || s.voice,
    transcriptionProvider: env[`STT_PROVIDER_${key}`]?.trim() || s.transcriptionProvider,
    speechModel: env[`STT_MODEL_${key}`]?.trim() || s.speechModel,
  };
}

// Fixed lines avoid gendered first-person verbs ("we" forms), so any voice fits.
export const TEXT: Record<LangCode, LanguageText> = {
  'hi-IN': {
    name: 'Hindi',
    greetingNew:
      'नमस्ते! भाव बोलो में आपका स्वागत है। यहाँ आप आज के मंडी भाव और मौसम पूछ सकते हैं। मराठी के लिए 2 दबाइए, इंग्लिश के लिए 3। बताइए, किस फ़सल का भाव चाहिए?',
    greetingKnown: (crop) =>
      crop
        ? `नमस्ते! भाव बोलो में फिर से स्वागत है। क्या आज भी ${crop} का भाव बताएँ, या कोई और फ़सल?`
        : 'नमस्ते! भाव बोलो में फिर से स्वागत है। बताइए, किस फ़सल का भाव चाहिए?',
    callbackGreeting: (crop) => `नमस्ते! भाव बोलो से आपका कॉलबैक है। आपने ${crop} का भाव पूछा था, एक पल में बताते हैं।`,
    switched: 'ठीक है, अब हिंदी में बात करते हैं। किस फ़सल का भाव चाहिए?',
    fillerPrices: 'एक पल, आज के भाव देख रहे हैं।',
    fillerWeather: 'एक पल, मौसम देख रहे हैं।',
    fillerThinking: 'जी, एक पल।',
    help: 'आप किसी भी फ़सल का भाव, पास की सबसे अच्छी मंडी, या अगले तीन दिन का मौसम पूछ सकते हैं। हिंदी के लिए 1, मराठी के लिए 2, इंग्लिश के लिए 3, और दोबारा सुनने के लिए 9 दबाइए।',
    trouble: 'माफ़ कीजिए, अभी जवाब देने में दिक्कत हो रही है। कृपया एक बार फिर बोलिए।',
    failed: 'माफ़ कीजिए, अभी तकनीकी दिक्कत है। कृपया थोड़ी देर बाद फिर कॉल करें।',
    timeUp: 'आज के लिए इतना ही समय है। भाव बोलो को कॉल करने के लिए धन्यवाद। नमस्ते!',
    nothingToRepeat: 'अभी दोहराने के लिए कुछ नहीं है। बताइए, किस फ़सल का भाव चाहिए?',
  },
  'mr-IN': {
    name: 'Marathi',
    greetingNew:
      'नमस्कार! भाव बोलो मध्ये आपले स्वागत आहे. इथे तुम्ही आजचे बाजारभाव आणि हवामान विचारू शकता. कोणत्या पिकाचा भाव हवा आहे?',
    greetingKnown: (crop) =>
      crop
        ? `नमस्कार! भाव बोलो मध्ये पुन्हा स्वागत आहे. आजही ${crop} चा भाव सांगू, की दुसरे पीक?`
        : 'नमस्कार! भाव बोलो मध्ये पुन्हा स्वागत आहे. कोणत्या पिकाचा भाव हवा आहे?',
    callbackGreeting: (crop) => `नमस्कार! भाव बोलो कडून तुमचा कॉलबॅक आहे. तुम्ही ${crop} चा भाव विचारला होता, लगेच सांगत आहोत.`,
    switched: 'ठीक आहे, आता मराठीत बोलूया. कोणत्या पिकाचा भाव हवा आहे?',
    fillerPrices: 'एक क्षण, आजचे भाव पाहत आहोत.',
    fillerWeather: 'एक क्षण, हवामान पाहत आहोत.',
    fillerThinking: 'हो, एक क्षण.',
    help: 'तुम्ही कोणत्याही पिकाचा भाव, जवळची सर्वात चांगली बाजार समिती, किंवा पुढच्या तीन दिवसांचे हवामान विचारू शकता. हिंदीसाठी 1, मराठीसाठी 2, इंग्रजीसाठी 3, आणि पुन्हा ऐकण्यासाठी 9 दाबा.',
    trouble: 'माफ करा, आत्ता उत्तर देण्यात अडचण येत आहे. कृपया पुन्हा एकदा बोला.',
    failed: 'माफ करा, सध्या तांत्रिक अडचण आहे. कृपया थोड्या वेळाने पुन्हा कॉल करा.',
    timeUp: 'आजसाठी एवढाच वेळ आहे. भाव बोलो ला कॉल केल्याबद्दल धन्यवाद. नमस्कार!',
    nothingToRepeat: 'आत्ता पुन्हा सांगण्यासारखे काही नाही. कोणत्या पिकाचा भाव हवा आहे?',
  },
  'en-IN': {
    name: 'English',
    greetingNew:
      "Hello! Welcome to Bhav Bolo. You can ask today's mandi prices and the weather. For Hindi press 1, for Marathi press 2. Which crop's price do you need?",
    greetingKnown: (crop) =>
      crop
        ? `Hello, and welcome back to Bhav Bolo. Shall we check ${crop} prices again, or another crop?`
        : "Hello, and welcome back to Bhav Bolo. Which crop's price do you need?",
    callbackGreeting: (crop) => `Hello! This is your Bhav Bolo callback. You asked for ${crop} prices; one moment.`,
    switched: "Okay, let's talk in English. Which crop's price do you need?",
    fillerPrices: "One moment, checking today's prices.",
    fillerWeather: 'One moment, checking the weather.',
    fillerThinking: 'Okay, one moment.',
    help: 'You can ask the price of any crop, the best nearby mandi, or the weather for the next three days. Press 1 for Hindi, 2 for Marathi, 3 for English, and 9 to hear the last answer again.',
    trouble: "Sorry, I'm having trouble answering right now. Please say that once more.",
    failed: 'Sorry, we have a technical problem right now. Please call again a little later.',
    timeUp: "That's all the time we have today. Thank you for calling Bhav Bolo. Goodbye!",
    nothingToRepeat: "There's nothing to repeat yet. Which crop's price do you need?",
  },
};

export const DTMF_LANG: Record<string, LangCode> = { '1': 'hi-IN', '2': 'mr-IN', '3': 'en-IN' };
