import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// The key is the Pinwheel API secret, used as UTF-8 bytes
const secret = 'test_api_secret';
process.env.PINWHEEL_WEBHOOK_SECRET = secret;
delete process.env.PINWHEEL_WEBHOOK_TOLERANCE_SECONDS;

import { POST, verifyPinwheelSignature, isTimestampFresh } from '../app/webhooks/pinwheel/route';

// Doc sample payload (direct_deposit_switch.added)
const switchEvent = {
  event: 'direct_deposit_switch.added',
  event_id: '5a141122-4235-4fa1-bd76-0628573880b0',
  payload: {
    account_id: '449e7a5c-69d3-4b8a-aaaf-5c9b713ebc65',
    platform_id: 'fce3eee0-285b-496f-9b36-30e976194736',
    platform_name: 'Justworks',
    end_user_id: 'my_user_12345',
    link_token_id: '4787acbc-11cf-4db3-998c-5ea7c4feebcd',
    name: 'direct_deposit_switch',
    timestamp: '2021-01-12T02:36:01.287148+00:00',
    outcome: 'success',
    params: { action: 'full_switch' },
  },
};
const body = JSON.stringify(switchEvent);

/** "v2=" + hex(HMAC-SHA256(key, "v2:" + timestamp + ":" + rawBody)) */
function sign(rawBody: string | Buffer, timestamp: string, key = secret): string {
  const message = Buffer.concat([
    Buffer.from(`v2:${timestamp}:`, 'utf8'),
    Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody),
  ]);
  return 'v2=' + crypto.createHmac('sha256', Buffer.from(key, 'utf8')).update(message).digest('hex');
}

const nowSeconds = () => String(Math.floor(Date.now() / 1000));

function makeRequest(
  rawBody: string | Buffer,
  opts: { timestamp?: string | null; signature?: string | null } = {}
): NextRequest {
  const timestamp = opts.timestamp === undefined ? nowSeconds() : opts.timestamp;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const signature = opts.signature === undefined ? sign(rawBody, timestamp ?? '') : opts.signature;
  if (signature !== null) headers['x-pinwheel-signature'] = signature;
  if (timestamp !== null) headers['x-timestamp'] = timestamp;
  return new NextRequest('http://localhost:3000/webhooks/pinwheel', {
    method: 'POST',
    headers,
    body: new Uint8Array(Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody)),
  });
}

describe('verifyPinwheelSignature', () => {
  const ts = '1609205925';
  const raw = Buffer.from(body);

  it('matches a fixed known-answer vector (timestamp 860860860, key TEST_KEY)', () => {
    // Computed independently with openssl
    const vector = Buffer.from('{"event":"income.added","event_id":"5a141122-4235-4fa1-bd76-0628573880b0","payload":{}}');
    const sig = 'v2=5512ea94faaf8239bfe8ecc9472aeb48f870f24a5bc9563703276788fdd7c699';
    expect(verifyPinwheelSignature(vector, sig, '860860860', 'TEST_KEY')).toBe(true);
    expect(verifyPinwheelSignature(vector, sig, '860860861', 'TEST_KEY')).toBe(false);
  });

  it('accepts a valid signature, including uppercase hex', () => {
    const sig = sign(raw, ts);
    expect(verifyPinwheelSignature(raw, sig, ts, secret)).toBe(true);
    expect(verifyPinwheelSignature(raw, 'v2=' + sig.slice(3).toUpperCase(), ts, secret)).toBe(true);
  });

  it('rejects another secret, timestamp or body', () => {
    expect(verifyPinwheelSignature(raw, sign(raw, ts, 'other'), ts, secret)).toBe(false);
    expect(verifyPinwheelSignature(raw, sign(raw, ts), '1609205926', secret)).toBe(false);
    expect(verifyPinwheelSignature(Buffer.from('{}'), sign(raw, ts), ts, secret)).toBe(false);
  });

  it('rejects missing values', () => {
    const sig = sign(raw, ts);
    expect(verifyPinwheelSignature(raw, null, ts, secret)).toBe(false);
    expect(verifyPinwheelSignature(raw, '', ts, secret)).toBe(false);
    expect(verifyPinwheelSignature(raw, sig, null, secret)).toBe(false);
    expect(verifyPinwheelSignature(raw, sig, '', secret)).toBe(false);
    expect(verifyPinwheelSignature(raw, sig, ts, undefined)).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(raw, ts);
    const hex = sig.slice(3);
    expect(verifyPinwheelSignature(raw, hex, ts, secret)).toBe(false);
    expect(verifyPinwheelSignature(raw, 'v1=' + hex, ts, secret)).toBe(false);
    expect(verifyPinwheelSignature(raw, sig.slice(0, -1), ts, secret)).toBe(false);
    expect(verifyPinwheelSignature(raw, sig + '0', ts, secret)).toBe(false);
    expect(verifyPinwheelSignature(raw, sig.slice(0, -1) + 'g', ts, secret)).toBe(false);
    expect(verifyPinwheelSignature(raw, `${sig},${sig}`, ts, secret)).toBe(false);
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
    expect(isTimestampFresh('not-a-number', 300, now)).toBe(false);
  });
});

describe('POST /webhooks/pinwheel', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "payload": {"account_id": "449e7a5c",  "outcome": "success"}, "event": "income.added", "event_id": "e1", "note": "paid 💸 héllo" }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('verifies non-text bytes (then rejects them as JSON)', async () => {
    const binary = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const res = await POST(makeRequest(binary));
    expect(res.status).toBe(400); // signature passed; body is not JSON
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await POST(makeRequest(body, { timestamp: '1609205925' }));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const ts = nowSeconds();
    const res = await POST(makeRequest(body.replace('full_switch', 'partial_switch'), { timestamp: ts, signature: sign(body, ts) }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const ts = nowSeconds();
    const res = await POST(makeRequest(body, { timestamp: ts, signature: sign(body, ts, 'wrong_secret') }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await POST(makeRequest(body, { signature: 'v2=not-hex' }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature header is missing', async () => {
    const res = await POST(makeRequest(body, { signature: null }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the timestamp header is missing', async () => {
    const res = await POST(makeRequest(body, { timestamp: null, signature: sign(body, '') }));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
  });

  it.each([
    'account.added', 'direct_deposit_switch.added', 'income.added', 'employment.added',
    'paystubs.added', 'identity.added', 'something.new',
  ])('acknowledges %s', async (event) => {
    const res = await POST(makeRequest(JSON.stringify({ ...switchEvent, event })));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.PINWHEEL_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.PINWHEEL_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const res = await POST(makeRequest(body, { timestamp: String(Math.floor(Date.now() / 1000) - 3600) }));
      expect(res.status).toBe(401);
    });
  });
});
