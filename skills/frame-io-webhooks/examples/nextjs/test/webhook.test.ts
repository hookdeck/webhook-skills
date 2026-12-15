import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

const secret = 'test_frame_io_signing_secret';
process.env.FRAME_IO_WEBHOOK_SECRET = secret;
delete process.env.FRAME_IO_WEBHOOK_TOLERANCE_SECONDS;

import { POST, verifyFrameioSignature, isTimestampFresh } from '../app/webhooks/frame-io/route';

// Published test vector from Frame.io's legacy webhook docs (same signing scheme):
// https://developer.frame.io/platform/v2/webhooks-overview
const VECTOR = {
  secret: 'yxSE59T0gtZOFZxw6UhLwTkhd2m8ntNSdSWnApQ0xOnMEzSoXbD8sGFP4bzb7MbS',
  timestamp: '1604004499',
  body: '{"project":{"id":"f348e9f4-f142-42f9-b3bf-478d93f0feb4"},"resource":{"id":"6aad9151-c216-4d6f-b5e9-530df551a426","type":"asset"},"team":{"id":"aa891687-4b1e-4150-9b6d-9e4911c5b436"},"type":"asset.label.updated","user":{"id":"59c9ade1-311b-4c3b-8231-b9d88e9a1a85"}}',
  signature: 'v0=a77ce6856e609c884575c2fd211d07a9ad1c3f72e19c06ff710e8f086ffca883',
};

// V4 doc example payload (file.ready)
const filePayload = {
  account: { id: '6f70f1bd-7e89-4a7e-b4d3-7e576585a181' },
  project: { id: '7e46e495-4444-4555-8649-bee4d391a997' },
  resource: { id: 'd3075547-4e64-45f0-ad12-d075660eddd2', type: 'file' },
  type: 'file.ready',
  user: { id: '56556a3f-859f-4b38-b6c6-e8625b5da8a5' },
  workspace: { id: '378fcbf7-6f88-4224-8139-6a743ed940b2' },
};
const body = JSON.stringify(filePayload);

/** "v0=" + hex(HMAC-SHA256(secret, "v0:" + timestamp + ":" + rawBody)) */
function sign(rawBody: string, timestamp: string, key = secret): string {
  const message = Buffer.concat([Buffer.from(`v0:${timestamp}:`), Buffer.from(rawBody)]);
  return 'v0=' + crypto.createHmac('sha256', key).update(message).digest('hex');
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
  if (signature !== null) headers['x-frameio-signature'] = signature;
  if (timestamp !== null) headers['x-frameio-request-timestamp'] = timestamp;
  return new NextRequest('http://localhost:3000/webhooks/frame-io', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('verifyFrameioSignature', () => {
  const ts = '1700000000';
  const raw = Buffer.from(body);

  it('matches the published Frame.io test vector', () => {
    expect(
      verifyFrameioSignature(Buffer.from(VECTOR.body), VECTOR.signature, VECTOR.timestamp, VECTOR.secret)
    ).toBe(true);
    expect(sign(VECTOR.body, VECTOR.timestamp, VECTOR.secret)).toBe(VECTOR.signature);
  });

  it('accepts a valid signature', () => {
    expect(verifyFrameioSignature(raw, sign(body, ts), ts, secret)).toBe(true);
  });

  it('rejects another secret, timestamp or body', () => {
    expect(verifyFrameioSignature(raw, sign(body, ts, 'wrong_secret'), ts, secret)).toBe(false);
    expect(verifyFrameioSignature(raw, sign(body, ts), '1700000001', secret)).toBe(false);
    expect(verifyFrameioSignature(Buffer.from('{}'), sign(body, ts), ts, secret)).toBe(false);
  });

  it('rejects missing values', () => {
    const sig = sign(body, ts);
    expect(verifyFrameioSignature(raw, null, ts, secret)).toBe(false);
    expect(verifyFrameioSignature(raw, '', ts, secret)).toBe(false);
    expect(verifyFrameioSignature(raw, sig, null, secret)).toBe(false);
    expect(verifyFrameioSignature(raw, sig, '', secret)).toBe(false);
    expect(verifyFrameioSignature(raw, sig, ts, undefined)).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    const hex = sig.slice(3);
    expect(verifyFrameioSignature(raw, hex, ts, secret)).toBe(false);
    expect(verifyFrameioSignature(raw, 'v1=' + hex, ts, secret)).toBe(false);
    expect(verifyFrameioSignature(raw, sig.slice(0, -1), ts, secret)).toBe(false);
    expect(verifyFrameioSignature(raw, sig + 'a', ts, secret)).toBe(false);
    expect(verifyFrameioSignature(raw, sig.slice(0, -1) + 'g', ts, secret)).toBe(false);
    expect(verifyFrameioSignature(raw, `${sig},${sig}`, ts, secret)).toBe(false);
    expect(verifyFrameioSignature(raw, ` ${sig}`, ts, secret)).toBe(false);
  });

  it('accepts the hex digest in either case', () => {
    const sig = sign(body, ts);
    expect(verifyFrameioSignature(raw, 'v0=' + sig.slice(3).toUpperCase(), ts, secret)).toBe(true);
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

describe('POST /webhooks/frame-io', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('accepts the published test vector end to end', async () => {
    process.env.FRAME_IO_WEBHOOK_SECRET = VECTOR.secret;
    try {
      const res = await POST(
        makeRequest(VECTOR.body, { timestamp: VECTOR.timestamp, signature: VECTOR.signature })
      );
      expect(res.status).toBe(200);
    } finally {
      process.env.FRAME_IO_WEBHOOK_SECRET = secret;
    }
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "type": "comment.created",  "resource": { "id": "c1", "type": "comment" }, "note": "héllo ✓" }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await POST(makeRequest(body, { timestamp: '1604004499' }));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const tampered = JSON.stringify({ ...filePayload, type: 'file.deleted' });
    const res = await POST(makeRequest(tampered, { signature: sign(body, nowSeconds()) }));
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
    const res = await POST(makeRequest(body, { timestamp: null }));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
  });

  it.each([
    'file.created', 'file.upload.completed', 'file.ready', 'file.updated', 'file.versioned',
    'comment.created', 'comment.completed', 'folder.created', 'project.created', 'share.viewed',
    'something.new',
  ])('acknowledges %s', async (type) => {
    const res = await POST(makeRequest(JSON.stringify({ ...filePayload, type })));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.FRAME_IO_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.FRAME_IO_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const stale = String(Math.floor(Date.now() / 1000) - 3600);
      const res = await POST(makeRequest(body, { timestamp: stale }));
      expect(res.status).toBe(401);
    });
  });
});
