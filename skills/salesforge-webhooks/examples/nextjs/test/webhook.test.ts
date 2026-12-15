import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// Salesforge signing secrets look like whsec_<base64url>. The WHOLE string,
// prefix included, is the HMAC key (it is not decoded). This is the secret
// from Salesforge's published test vector.
const SECRET = 'whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
process.env.SALESFORGE_WEBHOOK_SECRET = SECRET;
delete process.env.SALESFORGE_WEBHOOK_TOLERANCE_SECONDS;

import { POST } from '../app/webhooks/salesforge/route';
import { verifySalesforgeSignature, parseSignatureHeader, isTimestampFresh } from '../lib/salesforge';

// Published test vector:
// https://developer.salesforge.ai/products/salesforge/verify-webhook-signatures
const VECTOR = {
  eventId: 'wh_0123456789abcdef',
  header: 't=1754563200,v1=d35d432699cc9e59eb73da4396b9a3a96003ba6a9ae259256d270ff3c8f24207',
  body: '{"webhookInfo":{"type":"email_sent"}}',
};

const EVENT_ID = 'wh_0123456789abcdef';
const body = JSON.stringify({ webhookInfo: { type: 'email_sent' } });

/** hex(HMAC-SHA256(whole secret, event_id + "." + t + "." + raw body)) */
function sign(rawBody: string, eventId: string, t: string, key = SECRET): string {
  return crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(`${eventId}.${t}.`), Buffer.from(rawBody)]))
    .digest('hex');
}

function header(
  rawBody: string,
  opts: { eventId?: string; t?: string; key?: string } = {}
): string {
  const t = opts.t ?? String(Math.floor(Date.now() / 1000));
  return `t=${t},v1=${sign(rawBody, opts.eventId ?? EVENT_ID, t, opts.key)}`;
}

function makeRequest(
  rawBody: string,
  opts: { eventId?: string | null; signature?: string | null } = {}
): NextRequest {
  const eventId = opts.eventId === undefined ? EVENT_ID : opts.eventId;
  const signature =
    opts.signature === undefined ? header(rawBody, { eventId: eventId ?? '' }) : opts.signature;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (signature !== null) headers['x-salesforgeai-webhook-signature'] = signature;
  if (eventId !== null) headers['x-salesforgeai-webhook-event-id'] = eventId;
  return new NextRequest('http://localhost:3000/webhooks/salesforge', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('published test vector', () => {
  const raw = Buffer.from(VECTOR.body, 'utf8');

  it('verifies', () => {
    expect(verifySalesforgeSignature(raw, VECTOR.header, VECTOR.eventId, SECRET).valid).toBe(true);
  });

  it('fails when one byte of the secret, event ID or body changes', () => {
    expect(verifySalesforgeSignature(raw, VECTOR.header, VECTOR.eventId, SECRET.slice(0, -1) + 'g').valid).toBe(false);
    expect(verifySalesforgeSignature(raw, VECTOR.header, 'wh_0123456789abcdeg', SECRET).valid).toBe(false);
    expect(
      verifySalesforgeSignature(Buffer.from(VECTOR.body.replace('sent', 'sens')), VECTOR.header, VECTOR.eventId, SECRET).valid
    ).toBe(false);
  });

  it('fails when the whsec_ prefix is stripped from the key', () => {
    expect(verifySalesforgeSignature(raw, VECTOR.header, VECTOR.eventId, SECRET.slice('whsec_'.length)).valid).toBe(false);
  });

  it('is accepted by the endpoint with the timestamp check off', async () => {
    const res = await POST(makeRequest(VECTOR.body, { eventId: VECTOR.eventId, signature: VECTOR.header }));
    expect(res.status).toBe(200);
  });
});

describe('parseSignatureHeader', () => {
  it('splits on commas, then on the first =', () => {
    expect(parseSignatureHeader('t=1,v1=ab=cd,x=y')).toEqual({ t: ['1'], v1: ['ab=cd'] });
  });
});

describe('verifySalesforgeSignature', () => {
  const raw = Buffer.from(body);
  const t = '1754563200';

  it('accepts a valid signature and returns the signed timestamp', () => {
    expect(verifySalesforgeSignature(raw, header(body, { t }), EVENT_ID, SECRET)).toEqual({ valid: true, timestamp: t });
  });

  it('rejects a wrong secret, event ID, timestamp or body', () => {
    expect(verifySalesforgeSignature(raw, header(body, { t, key: 'whsec_other' }), EVENT_ID, SECRET).valid).toBe(false);
    expect(verifySalesforgeSignature(raw, header(body, { t }), 'wh_other', SECRET).valid).toBe(false);
    const sig = sign(body, EVENT_ID, t);
    expect(verifySalesforgeSignature(raw, `t=1754563201,v1=${sig}`, EVENT_ID, SECRET).valid).toBe(false);
    expect(verifySalesforgeSignature(Buffer.from('{}'), header(body, { t }), EVENT_ID, SECRET).valid).toBe(false);
  });

  it('rejects missing values', () => {
    const h = header(body, { t });
    expect(verifySalesforgeSignature(raw, null, EVENT_ID, SECRET).valid).toBe(false);
    expect(verifySalesforgeSignature(raw, '', EVENT_ID, SECRET).valid).toBe(false);
    expect(verifySalesforgeSignature(raw, h, null, SECRET).valid).toBe(false);
    expect(verifySalesforgeSignature(raw, h, '', SECRET).valid).toBe(false);
    expect(verifySalesforgeSignature(raw, h, EVENT_ID, undefined).valid).toBe(false);
    expect(verifySalesforgeSignature(raw, h, EVENT_ID, '').valid).toBe(false);
  });

  it('rejects malformed headers without throwing', () => {
    const sig = sign(body, EVENT_ID, t);
    for (const bad of [
      `v1=${sig}`, // no t
      `t=${t}`, // no v1
      `t=${t},t=${t},v1=${sig}`, // two t
      `t=abc,v1=${sig}`,
      `t=${t},v1=${sig.slice(0, -1)}`, // short
      `t=${t},v1=${sig}0`, // long
      `t=${t},v1=${sig.slice(0, -1)}z`, // not hex
      `t=${t},v1=${sig.toUpperCase()}`, // not lowercase
      `t=${t}, v1=${sig}`, // not trimmed
      sig, // bare digest
    ]) {
      expect(verifySalesforgeSignature(raw, bad, EVENT_ID, SECRET).valid).toBe(false);
    }
  });
});

describe('isTimestampFresh', () => {
  const now = 1754563200;

  it('is off by default', () => {
    expect(isTimestampFresh('1', undefined, now)).toBe(true);
    expect(isTimestampFresh('1', 0, now)).toBe(true);
    expect(isTimestampFresh('1', NaN, now)).toBe(true);
  });

  it('uses seconds when enabled', () => {
    expect(isTimestampFresh(String(now - 299), 300, now)).toBe(true);
    expect(isTimestampFresh(String(now - 301), 300, now)).toBe(false);
    expect(isTimestampFresh(String(now + 301), 300, now)).toBe(false);
    expect(isTimestampFresh('not-a-number', 300, now)).toBe(false);
  });
});

describe('POST /webhooks/salesforge', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "webhookInfo": { "type": "email_replied" },  "note": "héllo" }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await POST(makeRequest('{"webhookInfo":{"type":"email_bounced"}}', { signature: header(body) }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with another secret', async () => {
    const res = await POST(makeRequest(body, { signature: header(body, { key: 'whsec_wrong' }) }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature header', async () => {
    const res = await POST(makeRequest(body, { signature: 'not-a-signature' }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature header is missing', async () => {
    const res = await POST(makeRequest(body, { signature: null }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the event ID header is missing', async () => {
    const res = await POST(makeRequest(body, { eventId: null, signature: header(body, { eventId: '' }) }));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
  });

  it.each([
    'email_sent', 'email_replied', 'lead_replied', 'email_bounced',
    'contact_unsubscribed', 'email_opened', 'something_new',
  ])('acknowledges %s', async (type) => {
    const res = await POST(makeRequest(JSON.stringify({ webhookInfo: { type } })));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.SALESFORGE_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.SALESFORGE_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const res = await POST(makeRequest(VECTOR.body, { eventId: VECTOR.eventId, signature: VECTOR.header }));
      expect(res.status).toBe(401);
    });
  });
});
