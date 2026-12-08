// X-Twilio-Signature: HMAC-SHA1 over the full URL followed by the POST parameters sorted by
// name (name + value, no separators), keyed with the account Auth Token, Base64-encoded.

import { createHmac, timingSafeEqual } from 'node:crypto';

export function twilioSignature(authToken: string, url: string, params: Record<string, string> = {}): string {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, k) => acc + k + params[k], url);
  return createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function isValidTwilioRequest(
  authToken: string,
  signature: string | undefined,
  url: string,
  params: Record<string, string> = {},
): boolean {
  if (!signature) return false;
  return same(twilioSignature(authToken, url, params), signature);
}

/** WebSocket handshakes carry no body; Twilio's docs suggest also trying the URL with a trailing slash. */
export function isValidTwilioHandshake(authToken: string, signature: string | undefined, url: string): boolean {
  const candidates = url.endsWith('/') ? [url] : [url, `${url}/`];
  return candidates.some((u) => isValidTwilioRequest(authToken, signature, u));
}
