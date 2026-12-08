// The one Twilio REST call we need: placing an outbound call for a booked callback.

export interface TwilioCredentials {
  accountSid: string;
  authToken: string;
}

export async function createCall(
  cred: TwilioCredentials,
  p: { to: string; from: string; url: string },
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const res = await fetchFn(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cred.accountSid)}/Calls.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${cred.accountSid}:${cred.authToken}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ To: p.to, From: p.from, Url: p.url, Method: 'POST', Timeout: '30' }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
  if (!res.ok || !body.sid) throw new Error(`Twilio ${res.status}${body.code ? ` ${body.code}` : ''}: ${body.message ?? 'call not created'}`);
  return body.sid;
}
