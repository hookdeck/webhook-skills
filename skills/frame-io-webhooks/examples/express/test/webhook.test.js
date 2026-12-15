const request = require('supertest');
const crypto = require('crypto');

// Set test environment variables before importing app
process.env.FRAME_IO_WEBHOOK_SECRET = 'test_frame_io_signing_secret';
delete process.env.FRAME_IO_WEBHOOK_TOLERANCE_SECONDS;

const { app, verifyFrameioSignature, isTimestampFresh } = require('../src/index');

const secret = process.env.FRAME_IO_WEBHOOK_SECRET;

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

/** "v0=" + hex(HMAC-SHA256(secret, "v0:" + timestamp + ":" + rawBody)) */
function sign(body, timestamp, key = secret) {
  const message = Buffer.concat([Buffer.from(`v0:${timestamp}:`), Buffer.from(body)]);
  return 'v0=' + crypto.createHmac('sha256', key).update(message).digest('hex');
}

function nowSeconds() {
  return String(Math.floor(Date.now() / 1000));
}

function send(body, { timestamp = nowSeconds(), signature, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/frame-io').set('Content-Type', contentType);
  const sig = signature === undefined ? sign(body, timestamp ?? '') : signature;
  if (sig !== null) req.set('X-Frameio-Signature', sig);
  if (timestamp !== null) req.set('X-Frameio-Request-Timestamp', timestamp);
  return req.send(body);
}

describe('verifyFrameioSignature', () => {
  const ts = '1700000000';
  const body = Buffer.from(JSON.stringify(filePayload));

  it('matches the published Frame.io test vector', () => {
    expect(
      verifyFrameioSignature(Buffer.from(VECTOR.body), VECTOR.signature, VECTOR.timestamp, VECTOR.secret)
    ).toBe(true);
    expect(sign(VECTOR.body, VECTOR.timestamp, VECTOR.secret)).toBe(VECTOR.signature);
  });

  it('accepts a valid signature', () => {
    expect(verifyFrameioSignature(body, sign(body, ts), ts, secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifyFrameioSignature(body, sign(body, ts, 'wrong_secret'), ts, secret)).toBe(false);
  });

  it('rejects a different timestamp', () => {
    expect(verifyFrameioSignature(body, sign(body, ts), '1700000001', secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    const tampered = Buffer.from(JSON.stringify({ ...filePayload, type: 'file.deleted' }));
    expect(verifyFrameioSignature(tampered, sign(body, ts), ts, secret)).toBe(false);
  });

  it('rejects missing signature, timestamp or secret', () => {
    const sig = sign(body, ts);
    expect(verifyFrameioSignature(body, undefined, ts, secret)).toBe(false);
    expect(verifyFrameioSignature(body, '', ts, secret)).toBe(false);
    expect(verifyFrameioSignature(body, sig, undefined, secret)).toBe(false);
    expect(verifyFrameioSignature(body, sig, '', secret)).toBe(false);
    expect(verifyFrameioSignature(body, sig, ts, undefined)).toBe(false);
    expect(verifyFrameioSignature(body, sig, ts, '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    const hex = sig.slice(3);
    expect(verifyFrameioSignature(body, hex, ts, secret)).toBe(false); // no prefix
    expect(verifyFrameioSignature(body, 'v1=' + hex, ts, secret)).toBe(false); // other version
    expect(verifyFrameioSignature(body, sig.slice(0, -1), ts, secret)).toBe(false); // short
    expect(verifyFrameioSignature(body, sig + 'a', ts, secret)).toBe(false); // long
    expect(verifyFrameioSignature(body, sig.slice(0, -1) + 'g', ts, secret)).toBe(false); // not hex
    expect(verifyFrameioSignature(body, `${sig},${sig}`, ts, secret)).toBe(false); // list-like
    expect(verifyFrameioSignature(body, ` ${sig}`, ts, secret)).toBe(false); // whitespace
  });

  it('accepts the hex digest in either case', () => {
    const sig = sign(body, ts);
    expect(verifyFrameioSignature(body, 'v0=' + sig.slice(3).toUpperCase(), ts, secret)).toBe(true);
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
  const body = JSON.stringify(filePayload);

  it('returns 200 for a valid webhook', async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('accepts the published test vector end to end', async () => {
    // The vector is signed with its own secret (and a 2020 timestamp)
    process.env.FRAME_IO_WEBHOOK_SECRET = VECTOR.secret;
    try {
      const res = await send(VECTOR.body, { timestamp: VECTOR.timestamp, signature: VECTOR.signature });
      expect(res.status).toBe(200);
    } finally {
      process.env.FRAME_IO_WEBHOOK_SECRET = secret;
    }
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies whose whitespace and non-ASCII bytes would not survive re-serialization', async () => {
    const raw = '{ "type": "comment.created",  "resource": { "id": "c1", "type": "comment" }, "note": "héllo ✓" }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await send(body, { timestamp: '1604004499' });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await send(JSON.stringify({ ...filePayload, type: 'file.deleted' }), {
      signature: sign(body, nowSeconds()),
    });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const ts = nowSeconds();
    const res = await send(body, { timestamp: ts, signature: sign(body, ts, 'wrong_secret') });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await send(body, { signature: 'not-a-signature' });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature header is missing', async () => {
    const res = await send(body, { signature: null });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the timestamp header is missing', async () => {
    const res = await send(body, { timestamp: null });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it.each([
    'file.created', 'file.upload.completed', 'file.ready', 'file.updated', 'file.versioned',
    'comment.created', 'comment.completed', 'folder.created', 'project.created', 'share.viewed',
    'something.new',
  ])('acknowledges %s', async (type) => {
    const res = await send(JSON.stringify({ ...filePayload, type }));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.FRAME_IO_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.FRAME_IO_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await send(body);
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const res = await send(body, { timestamp: String(Math.floor(Date.now() / 1000) - 3600) });
      expect(res.status).toBe(401);
    });
  });
});

describe('GET /health', () => {
  it('returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
