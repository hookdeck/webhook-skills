import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// Chatwoot secrets are 24-character alphanumeric tokens, used as-is (UTF-8).
const secret = 'test_webhook_secret';
process.env.CHATWOOT_WEBHOOK_SECRET = secret;
delete process.env.CHATWOOT_WEBHOOK_TOLERANCE_SECONDS;

import { POST, verifyChatwootSignature, isTimestampFresh } from '../app/webhooks/chatwoot/route';

// Shape of a message_created payload (trimmed)
const messagePayload = {
  event: 'message_created',
  id: 42,
  content: 'Hi',
  message_type: 'incoming',
  content_type: 'text',
  private: false,
  conversation: { id: 7, display_id: 7, status: 'open' },
  sender: { id: 1, name: 'contact-name', type: 'contact' },
  account: { id: 1, name: 'Chatwoot' },
};
const body = JSON.stringify(messagePayload);

/** "sha256=" + hex(HMAC-SHA256(secret, timestamp + "." + rawBody)) */
function sign(rawBody: string, timestamp: string, key = secret): string {
  return 'sha256=' + crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), Buffer.from(rawBody)]))
    .digest('hex');
}

function nowSeconds(): string {
  return String(Math.floor(Date.now() / 1000));
}

function makeRequest(
  rawBody: string,
  opts: { timestamp?: string | null; signature?: string | null } = {}
): NextRequest {
  const timestamp = opts.timestamp === undefined ? nowSeconds() : opts.timestamp;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const signature = opts.signature === undefined ? sign(rawBody, timestamp ?? '') : opts.signature;
  if (signature !== null) headers['x-chatwoot-signature'] = signature;
  if (timestamp !== null) headers['x-chatwoot-timestamp'] = timestamp;
  return new NextRequest('http://localhost:3000/webhooks/chatwoot', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('verifyChatwootSignature', () => {
  const ts = '1700000000';
  const raw = Buffer.from(body);

  it('matches a known-answer vector (computed independently with openssl)', () => {
    // printf '%s' '1700000000.{"event":"message_created","id":1,"content":"Hi"}' \
    //   | openssl dgst -sha256 -hmac 'test_webhook_secret' -hex
    const vectorBody = Buffer.from('{"event":"message_created","id":1,"content":"Hi"}');
    const vectorSig = 'sha256=1036ea521283a9286f1d2a68090955573d46ca005dd6ae677e85e3c7e2cdf225';
    expect(verifyChatwootSignature(vectorBody, vectorSig, ts, 'test_webhook_secret')).toBe(true);
  });

  it('accepts a valid signature', () => {
    expect(verifyChatwootSignature(raw, sign(body, ts), ts, secret)).toBe(true);
  });

  it('rejects the wrong secret, another timestamp or a tampered body', () => {
    expect(verifyChatwootSignature(raw, sign(body, ts, 'wrong_secret'), ts, secret)).toBe(false);
    expect(verifyChatwootSignature(raw, sign(body, ts), '1700000001', secret)).toBe(false);
    expect(verifyChatwootSignature(Buffer.from(body.replace('"Hi"', '"Bye"')), sign(body, ts), ts, secret)).toBe(false);
  });

  it('rejects missing values', () => {
    const sig = sign(body, ts);
    expect(verifyChatwootSignature(raw, null, ts, secret)).toBe(false);
    expect(verifyChatwootSignature(raw, '', ts, secret)).toBe(false);
    expect(verifyChatwootSignature(raw, sig, null, secret)).toBe(false);
    expect(verifyChatwootSignature(raw, sig, '', secret)).toBe(false);
    expect(verifyChatwootSignature(raw, sig, ts, undefined)).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    const hex = sig.slice('sha256='.length);
    expect(verifyChatwootSignature(raw, hex, ts, secret)).toBe(false);
    expect(verifyChatwootSignature(raw, sig.slice(0, -1), ts, secret)).toBe(false);
    expect(verifyChatwootSignature(raw, sig + '0', ts, secret)).toBe(false);
    expect(verifyChatwootSignature(raw, sig.slice(0, -1) + 'g', ts, secret)).toBe(false);
    expect(verifyChatwootSignature(raw, 'sha256=' + hex.toUpperCase(), ts, secret)).toBe(false);
    expect(verifyChatwootSignature(raw, `${sig},${sig}`, ts, secret)).toBe(false);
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

describe('POST /webhooks/chatwoot', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "event": "message_created",  "id": 42, "content": "héllo \\u00e9" }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await POST(makeRequest(body, { timestamp: '1700000000' }));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const ts = nowSeconds();
    const res = await POST(makeRequest(body.replace('"Hi"', '"Bye"'), { timestamp: ts, signature: sign(body, ts) }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const ts = nowSeconds();
    const res = await POST(makeRequest(body, { timestamp: ts, signature: sign(body, ts, 'wrong_secret') }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await POST(makeRequest(body, { signature: 'not-a-signature' }));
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
    'message_created', 'message_updated', 'conversation_created', 'conversation_updated',
    'conversation_status_changed', 'contact_created', 'webwidget_triggered', 'something_new',
  ])('acknowledges %s', async (event) => {
    const res = await POST(makeRequest(JSON.stringify({ ...messagePayload, event })));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.CHATWOOT_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.CHATWOOT_WEBHOOK_TOLERANCE_SECONDS; });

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
