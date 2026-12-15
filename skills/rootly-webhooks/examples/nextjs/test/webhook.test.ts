import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// Rootly generates the endpoint's signing secret; any string works for tests.
const secret = 'rootly_test_secret';
process.env.ROOTLY_WEBHOOK_SECRET = secret;
delete process.env.ROOTLY_WEBHOOK_TOLERANCE_SECONDS;

import { POST } from '../app/webhooks/rootly/route';
import { parseRootlySignature, verifyRootlySignature, isTimestampFresh } from '../lib/rootly';

// Trimmed from the incident.created example in Rootly's Event Payloads docs
const incidentPayload = {
  event: {
    id: '9839c4ca-5e7b-416d-ad95-d09ae0c8eead',
    type: 'incident.created',
    issued_at: '2022-11-27T19:44:33.633-08:00',
  },
  data: {
    id: 'b7eed587-50e6-44fe-b010-7a2bb05d737a',
    sequential_id: 19,
    title: 'Sparkling Frost',
    slug: 'sparkling-frost',
    status: 'started',
  },
};
const body = JSON.stringify(incidentPayload);

/** hex(HMAC-SHA256(secret, t + rawBody)), no separator */
function sign(rawBody: string | Buffer, timestamp: string, key = secret): string {
  return crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(timestamp, 'utf8'), Buffer.from(rawBody)]))
    .digest('hex');
}

function header(rawBody: string | Buffer, timestamp = String(Math.floor(Date.now() / 1000)), key = secret): string {
  return `t=${timestamp},v1=${sign(rawBody, timestamp, key)}`;
}

function makeRequest(rawBody: string, signatureHeader?: string | null): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const value = signatureHeader === undefined ? header(rawBody) : signatureHeader;
  if (value !== null) headers['x-rootly-signature'] = value;
  return new NextRequest('http://localhost:3000/webhooks/rootly', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('fixed vector', () => {
  // Computed independently with:
  // printf '%s' '1700000000{"event":{"id":"9839c4ca-5e7b-416d-ad95-d09ae0c8eead","type":"incident.created"}}' \
  //   | openssl dgst -sha256 -hmac 'rootly_test_secret' -hex
  it('verifies', () => {
    const raw = Buffer.from('{"event":{"id":"9839c4ca-5e7b-416d-ad95-d09ae0c8eead","type":"incident.created"}}');
    const value = 't=1700000000,v1=2f2165361531673b46e109755cfd26c0b038daaac6e4c3b5705bd2319b9bb985';
    expect(verifyRootlySignature(raw, value, 'rootly_test_secret')).toBe(true);
  });
});

describe('parseRootlySignature', () => {
  it('parses t and v1', () => {
    expect(parseRootlySignature('t=1492774588,v1=abc')).toEqual({ timestamp: '1492774588', signatures: ['abc'] });
  });

  it('rejects missing or malformed headers', () => {
    expect(parseRootlySignature(null)).toBeNull();
    expect(parseRootlySignature('')).toBeNull();
    expect(parseRootlySignature('v1=abc')).toBeNull();
    expect(parseRootlySignature('t=123')).toBeNull();
    expect(parseRootlySignature('t=abc,v1=abc')).toBeNull();
    expect(parseRootlySignature('t=1,t=2,v1=abc')).toBeNull();
  });
});

describe('verifyRootlySignature', () => {
  const ts = '1700000000';
  const raw = Buffer.from(body);

  it('accepts a valid signature', () => {
    expect(verifyRootlySignature(raw, header(raw, ts), secret)).toBe(true);
  });

  it('accepts when any v1 matches', () => {
    expect(verifyRootlySignature(raw, `t=${ts},v1=${'0'.repeat(64)},v1=${sign(raw, ts)}`, secret)).toBe(true);
  });

  it('rejects another secret, timestamp or body', () => {
    expect(verifyRootlySignature(raw, header(raw, ts, 'wrong_secret'), secret)).toBe(false);
    expect(verifyRootlySignature(raw, `t=1700000001,v1=${sign(raw, ts)}`, secret)).toBe(false);
    expect(verifyRootlySignature(Buffer.from('{}'), header(raw, ts), secret)).toBe(false);
  });

  it('rejects a "t.body" signature (Rootly uses no separator)', () => {
    const dotted = crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
    expect(verifyRootlySignature(raw, `t=${ts},v1=${dotted}`, secret)).toBe(false);
  });

  it('rejects a missing secret', () => {
    expect(verifyRootlySignature(raw, header(raw, ts), undefined)).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(raw, ts);
    expect(verifyRootlySignature(raw, `t=${ts},v1=${sig.slice(0, -1)}`, secret)).toBe(false);
    expect(verifyRootlySignature(raw, `t=${ts},v1=${sig}00`, secret)).toBe(false);
    expect(verifyRootlySignature(raw, `t=${ts},v1=${sig.slice(0, 63)}g`, secret)).toBe(false);
    expect(verifyRootlySignature(raw, sig, secret)).toBe(false);
  });
});

describe('isTimestampFresh', () => {
  const now = 1700000000;

  it('is off by default', () => {
    expect(isTimestampFresh('1', undefined, now)).toBe(true);
    expect(isTimestampFresh('1', 0, now)).toBe(true);
    expect(isTimestampFresh('1', NaN, now)).toBe(true);
  });

  it('uses seconds when enabled', () => {
    expect(isTimestampFresh(String(now - 299), 300, now)).toBe(true);
    expect(isTimestampFresh(String(now - 301), 300, now)).toBe(false);
    expect(isTimestampFresh(String(now + 301), 300, now)).toBe(false);
  });
});

describe('POST /webhooks/rootly', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('verifies bodies whose whitespace and non-ASCII bytes would not survive re-serialization', async () => {
    const raw = '{ "event": {"id": "e1", "type": "incident.created"},  "data": {"title": "Café outage"} }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (Hookdeck retries and replays)', async () => {
    const res = await POST(makeRequest(body, header(body, '1492774588')));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await POST(makeRequest(body.replace('Sparkling Frost', 'Tampered'), header(body)));
    expect(res.status).toBe(401);
  });

  it('returns 401 for the wrong secret', async () => {
    const res = await POST(makeRequest(body, header(body, undefined, 'wrong_secret')));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed header', async () => {
    const res = await POST(makeRequest(body, 'not-a-signature'));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the header is missing', async () => {
    const res = await POST(makeRequest(body, null));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
  });

  it.each([
    'incident.created', 'incident.updated', 'incident.mitigated', 'incident.resolved',
    'alert.created', 'incident.cancelled', 'genius_workflow_run.failed', 'something.new',
  ])('acknowledges %s', async (type) => {
    const raw = JSON.stringify({ ...incidentPayload, event: { ...incidentPayload.event, type } });
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.ROOTLY_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.ROOTLY_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const stale = String(Math.floor(Date.now() / 1000) - 3600);
      const res = await POST(makeRequest(body, header(body, stale)));
      expect(res.status).toBe(401);
    });
  });
});
