// HTTP webhooks for Twilio plus the ConversationRelay WebSocket. Every request from Twilio is
// checked against X-Twilio-Signature before anything else happens.

import http from 'node:http';
import { WebSocketServer } from 'ws';
import { greetingFor } from './agent/prompt.js';
import type { Config } from './config.js';
import { cropName } from './data/commodities.js';
import { TEXT, isLang, type LangCode } from './languages.js';
import { CallSession, callerIdFor, isPhoneNumber, type SessionDeps } from './relay/session.js';
import { isValidTwilioHandshake, isValidTwilioRequest } from './twilio/signature.js';
import { HANGUP, relayTwiml, sayAndHangup } from './twilio/twiml.js';
import type { Store } from './store.js';

export interface AppDeps {
  config: Config;
  store: Store;
  session: SessionDeps;
  sampleMode: boolean;
  llmName: string;
  log: (event: string, data?: Record<string, unknown>) => void;
  maxSessions?: number;
  env?: NodeJS.ProcessEnv;
}

const MAX_BODY = 64 * 1024;

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res: http.ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(type.startsWith('text/html') ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } : {}),
  });
  res.end(body);
}

export function createServer(d: AppDeps): { server: http.Server; sessions: Set<CallSession> } {
  const { config, store, log } = d;
  const sessions = new Set<CallSession>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  const base = (req: http.IncomingMessage): string => {
    if (config.publicUrl) return config.publicUrl;
    const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0]!.trim();
    return `${proto}://${req.headers.host ?? 'localhost'}`;
  };
  const wsBase = (req: http.IncomingMessage) => base(req).replace(/^http/, 'ws');

  const signed = (req: http.IncomingMessage, params: Record<string, string>): boolean => {
    if (config.allowUnsigned) return true;
    if (!config.twilio.authToken) return false;
    const sig = req.headers['x-twilio-signature'];
    return isValidTwilioRequest(config.twilio.authToken, typeof sig === 'string' ? sig : undefined, base(req) + (req.url ?? '/'), params);
  };

  const twiml = (res: http.ServerResponse, xml: string) => send(res, 200, 'text/xml; charset=utf-8', xml);

  const relay = (req: http.IncomingMessage, lang: LangCode, greeting: string, parameters: Record<string, string>) =>
    relayTwiml({
      wsUrl: `${wsBase(req)}/relay`,
      actionUrl: `${base(req)}/voice/after?lang=${lang}`,
      lang,
      greeting,
      parameters: { lang, ...parameters },
      env: d.env,
    });

  const routes: Record<string, (req: http.IncomingMessage, res: http.ServerResponse, url: URL, params: Record<string, string>) => void> = {
    'POST /voice/incoming': (req, res, _url, p) => {
      const from = p.From;
      const profile = isPhoneNumber(from) ? store.getCaller(callerIdFor(from, config.phoneHashSecret)) : null;
      const lang = profile?.language ?? 'hi-IN';
      log('incoming', { callSid: p.CallSid, known: !!profile });
      twiml(res, relay(req, lang, greetingFor(profile, lang), {}));
    },
    'POST /voice/callback': (req, res, url, p) => {
      const cb = store.getCallback(Number(url.searchParams.get('id')));
      if (!cb || cb.status !== 'calling' || !cb.phone || cb.phone !== p.To) return twiml(res, HANGUP);
      twiml(res, relay(req, cb.language, TEXT[cb.language].callbackGreeting(cropName(cb.commodity, cb.language)), { callbackId: String(cb.id) }));
    },
    'POST /voice/after': (_req, res, url, p) => {
      const lang = isLang(url.searchParams.get('lang')) ? (url.searchParams.get('lang') as LangCode) : 'hi-IN';
      const failed = p.SessionStatus === 'failed' || !!p.ErrorCode;
      log('relay-ended', { callSid: p.CallSid, status: p.SessionStatus, error: p.ErrorCode, duration: p.SessionDuration });
      twiml(res, failed ? sayAndHangup(lang, TEXT[lang].failed) : HANGUP);
    },
    'GET /health': (_req, res) => {
      send(res, 200, 'application/json', JSON.stringify({
        ok: true,
        model: d.llmName,
        prices: { ...store.priceSummary(), sample: d.sampleMode },
        activeCalls: sessions.size,
        firstWordLatencyMs: store.latencyStats(),
      }));
    },
    'GET /': (_req, res) => send(res, 200, 'text/html; charset=utf-8', landingPage(config.twilio.phoneNumber)),
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://local');
      const route = routes[`${req.method} ${url.pathname}`];
      if (!route) return send(res, 404, 'text/plain', 'Not found');
      let params: Record<string, string> = {};
      if (req.method === 'POST') {
        params = Object.fromEntries(new URLSearchParams(await readBody(req)));
        if (!signed(req, params)) {
          log('rejected', { path: url.pathname, reason: 'bad signature' });
          return send(res, 403, 'text/plain', 'Forbidden');
        }
      }
      route(req, res, url, params);
    } catch (e) {
      log('http-error', { error: String(e) });
      if (!res.headersSent) send(res, 500, 'text/plain', 'Server error');
    }
  });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const sig = req.headers['x-twilio-signature'];
    const ok =
      url.pathname === '/relay' &&
      sessions.size < (d.maxSessions ?? 20) &&
      (config.allowUnsigned ||
        (!!config.twilio.authToken &&
          isValidTwilioHandshake(config.twilio.authToken, typeof sig === 'string' ? sig : undefined, wsBase(req) + (req.url ?? '/'))));
    if (!ok) {
      log('rejected', { path: url.pathname, reason: 'websocket not allowed' });
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const session = new CallSession({ send: (m) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m)) }, d.session);
      sessions.add(session);
      ws.on('message', (data, isBinary) => {
        if (!isBinary) session.handle(data.toString());
      });
      ws.on('close', () => {
        session.close();
        sessions.delete(session);
      });
      ws.on('error', (e) => log('ws-error', { error: String(e) }));
    });
  });

  return { server, sessions };
}

function landingPage(phone: string | null): string {
  const number = phone ? `<p class="n">Call <a href="tel:${phone}">${phone}</a></p>` : '<p class="n">Phone number coming soon.</p>';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bhav Bolo: mandi prices by phone</title>
<style>body{font:18px/1.5 system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1rem;color:#1d2a1f}h1{margin-bottom:.2rem}.n{font-size:1.6rem;font-weight:700}a{color:#1b6b3a}</style></head>
<body><h1>Bhav Bolo</h1><p>A phone line for farmers in Maharashtra: ask today's mandi prices, the best nearby market after transport, and the weather, in Hindi, Marathi or English.</p>
${number}<p>Try: "Lasalgaon mein aaj pyaaz ka bhav kya hai?" or "Latur la soybean cha bhav kay aahe?". Press 1 for Hindi, 2 for Marathi, 3 for English, 9 to repeat.</p>
<p>Prices: Agmarknet daily data from data.gov.in. Weather: Open-Meteo.</p></body></html>`;
}
