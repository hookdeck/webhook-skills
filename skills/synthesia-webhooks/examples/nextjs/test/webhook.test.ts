import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

const secret = 'test_synthesia_webhook_secret';
process.env.SYNTHESIA_WEBHOOK_SECRET = secret;
delete process.env.SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS;

import { POST } from '../app/webhooks/synthesia/route';
import { verifySynthesiaSignature, isTimestampFresh } from '../lib/synthesia';

// Doc example payloads
const completedEvent = {
  type: 'video.completed',
  data: {
    callbackId: 'john@example.com',
    captions: { srt: 'https://example.com/c.srt', vtt: 'https://example.com/c.vtt' },
    createdAt: 1602512112,
    description: 'This is my first synthetic video, made with the Synthesia API!',
    download: 'https://example.com/video.mp4',
    duration: '0:00:59.000000',
    id: '1234-abcd',
    lastUpdatedAt: 1602512112,
    status: 'complete',
    thumbnail: { image: 'https://example.com/t.jpg', gif: 'https://example.com/t.gif' },
    title: 'Hello, World!',
    visibility: 'private',
  },
};
const failedEvent = {
  type: 'video.failed',
  data: {
    id: '1234-abcd',
    title: 'Hello, World!',
    description: 'This is my first synthetic video, made with the Synthesia API!',
    status: 'error',
    createdAt: 1602512112,
    message: 'Video failed: User does not have access to Avatar 1234-abcd',
  },
};
const body = JSON.stringify(completedEvent);

/** hex(HMAC-SHA256(secret, timestamp + "." + rawBody)) */
function sign(rawBody: string | Buffer, timestamp: string, key = secret): string {
  return crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), Buffer.from(rawBody)]))
    .digest('hex');
}

const nowSeconds = () => String(Math.floor(Date.now() / 1000));

function makeRequest(
  rawBody: string,
  opts: { timestamp?: string | null; signature?: string | null } = {}
): NextRequest {
  const timestamp = opts.timestamp === undefined ? nowSeconds() : opts.timestamp;
  const signature = opts.signature === undefined ? sign(rawBody, timestamp ?? '') : opts.signature;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (signature !== null) headers['synthesia-signature'] = signature;
  if (timestamp !== null) headers['synthesia-timestamp'] = timestamp;
  return new NextRequest('http://localhost:3000/webhooks/synthesia', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('verifySynthesiaSignature', () => {
  const ts = '1700000000';
  const raw = Buffer.from(body);

  it('accepts a valid signature', () => {
    expect(verifySynthesiaSignature(raw, sign(body, ts), ts, secret)).toBe(true);
  });

  it('matches the scheme from Synthesia\'s docs (timestamp "." body, hex)', () => {
    const docSig = crypto.createHmac('sha256', Buffer.from(secret, 'utf8')).update(`${ts}.${body}`, 'utf8').digest('hex');
    expect(verifySynthesiaSignature(raw, docSig, ts, secret)).toBe(true);
  });

  it('rejects another secret, timestamp or body', () => {
    expect(verifySynthesiaSignature(raw, sign(body, ts, 'wrong_secret'), ts, secret)).toBe(false);
    expect(verifySynthesiaSignature(raw, sign(body, ts), '1700000001', secret)).toBe(false);
    expect(verifySynthesiaSignature(Buffer.from(JSON.stringify(failedEvent)), sign(body, ts), ts, secret)).toBe(false);
  });

  it('rejects a signature computed without the "." separator', () => {
    const noSep = crypto.createHmac('sha256', secret).update(ts + body).digest('hex');
    expect(verifySynthesiaSignature(raw, noSep, ts, secret)).toBe(false);
  });

  it('rejects missing values', () => {
    const sig = sign(body, ts);
    expect(verifySynthesiaSignature(raw, null, ts, secret)).toBe(false);
    expect(verifySynthesiaSignature(raw, '', ts, secret)).toBe(false);
    expect(verifySynthesiaSignature(raw, sig, null, secret)).toBe(false);
    expect(verifySynthesiaSignature(raw, sig, '', secret)).toBe(false);
    expect(verifySynthesiaSignature(raw, sig, ts, undefined)).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    expect(verifySynthesiaSignature(raw, sig.slice(0, -1), ts, secret)).toBe(false);
    expect(verifySynthesiaSignature(raw, sig + '0', ts, secret)).toBe(false);
    expect(verifySynthesiaSignature(raw, sig.slice(0, 63) + 'g', ts, secret)).toBe(false);
    expect(verifySynthesiaSignature(raw, 'sha256=' + sig, ts, secret)).toBe(false);
    expect(verifySynthesiaSignature(raw, sig + ',' + sig, ts, secret)).toBe(false);
    expect(verifySynthesiaSignature(raw, sig.toUpperCase(), ts, secret)).toBe(false);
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
    expect(isTimestampFresh('not-a-number', 300, now)).toBe(false);
  });
});

describe('POST /webhooks/synthesia', () => {
  it('returns 200 for a valid video.completed webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('returns 200 for a valid video.failed webhook', async () => {
    const res = await POST(makeRequest(JSON.stringify(failedEvent)));
    expect(res.status).toBe(200);
  });

  it('acknowledges unknown event types', async () => {
    const res = await POST(makeRequest(JSON.stringify({ type: 'something.new', data: {} })));
    expect(res.status).toBe(200);
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "type": "video.completed",  "data": { "id": "1234-abcd", "title": "Héllo, Wörld!" } }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await POST(makeRequest(body, { timestamp: '1602512112' }));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const ts = nowSeconds();
    const res = await POST(makeRequest(JSON.stringify(failedEvent), { timestamp: ts, signature: sign(body, ts) }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const ts = nowSeconds();
    const res = await POST(makeRequest(body, { timestamp: ts, signature: sign(body, ts, 'wrong_secret') }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await POST(makeRequest(body, { signature: 'not-hex' }));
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

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS; });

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
