const request = require('supertest');
const crypto = require('crypto');

// Set test environment variables before importing app
process.env.SYNTHESIA_WEBHOOK_SECRET = 'test_synthesia_webhook_secret';
delete process.env.SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS;

const { app, verifySynthesiaSignature, isTimestampFresh } = require('../src/index');

const secret = process.env.SYNTHESIA_WEBHOOK_SECRET;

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

/** hex(HMAC-SHA256(secret, timestamp + "." + rawBody)) */
function sign(body, timestamp, key = secret) {
  return crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), Buffer.from(body)]))
    .digest('hex');
}

const nowSeconds = () => String(Math.floor(Date.now() / 1000));

function send(body, { timestamp = nowSeconds(), signature, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/synthesia').set('Content-Type', contentType);
  if (signature !== null) req.set('Synthesia-Signature', signature ?? sign(body, timestamp ?? ''));
  if (timestamp !== null) req.set('Synthesia-Timestamp', timestamp);
  return req.send(body);
}

describe('verifySynthesiaSignature', () => {
  const ts = '1700000000';
  const body = Buffer.from(JSON.stringify(completedEvent));

  it('accepts a valid signature', () => {
    expect(verifySynthesiaSignature(body, sign(body, ts), ts, secret)).toBe(true);
  });

  it('matches the scheme from Synthesia\'s docs (timestamp "." body, hex)', () => {
    const message = `${ts}.${body.toString('utf8')}`;
    const docSig = crypto.createHmac('sha256', Buffer.from(secret, 'utf8')).update(message, 'utf8').digest('hex');
    expect(verifySynthesiaSignature(body, docSig, ts, secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifySynthesiaSignature(body, sign(body, ts, 'wrong_secret'), ts, secret)).toBe(false);
  });

  it('rejects a different timestamp', () => {
    expect(verifySynthesiaSignature(body, sign(body, ts), '1700000001', secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    const tampered = Buffer.from(JSON.stringify({ ...completedEvent, type: 'video.failed' }));
    expect(verifySynthesiaSignature(tampered, sign(body, ts), ts, secret)).toBe(false);
  });

  it('rejects a signature computed without the "." separator', () => {
    const noSep = crypto.createHmac('sha256', secret).update(ts + body.toString()).digest('hex');
    expect(verifySynthesiaSignature(body, noSep, ts, secret)).toBe(false);
  });

  it('rejects missing signature, timestamp or secret', () => {
    const sig = sign(body, ts);
    expect(verifySynthesiaSignature(body, undefined, ts, secret)).toBe(false);
    expect(verifySynthesiaSignature(body, '', ts, secret)).toBe(false);
    expect(verifySynthesiaSignature(body, sig, undefined, secret)).toBe(false);
    expect(verifySynthesiaSignature(body, sig, '', secret)).toBe(false);
    expect(verifySynthesiaSignature(body, sig, ts, undefined)).toBe(false);
    expect(verifySynthesiaSignature(body, sig, ts, '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    expect(verifySynthesiaSignature(body, sig.slice(0, -1), ts, secret)).toBe(false); // short
    expect(verifySynthesiaSignature(body, sig + '0', ts, secret)).toBe(false); // long
    expect(verifySynthesiaSignature(body, sig.slice(0, 63) + 'g', ts, secret)).toBe(false); // not hex
    expect(verifySynthesiaSignature(body, 'sha256=' + sig, ts, secret)).toBe(false); // prefix
    expect(verifySynthesiaSignature(body, sig + ',' + sig, ts, secret)).toBe(false); // list-like
    expect(verifySynthesiaSignature(body, sig.toUpperCase(), ts, secret)).toBe(false); // not lowercase
    expect(
      verifySynthesiaSignature(body, crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('base64'), ts, secret)
    ).toBe(false); // base64 instead of hex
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
  const body = JSON.stringify(completedEvent);

  it('returns 200 for a valid video.completed webhook', async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('returns 200 for a valid video.failed webhook', async () => {
    const res = await send(JSON.stringify(failedEvent));
    expect(res.status).toBe(200);
  });

  it('acknowledges unknown event types', async () => {
    const res = await send(JSON.stringify({ type: 'something.new', data: {} }));
    expect(res.status).toBe(200);
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies whose whitespace and non-ASCII bytes would not survive re-serialization', async () => {
    const raw = '{ "type": "video.completed",  "data": { "id": "1234-abcd", "title": "Héllo, Wörld!" } }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await send(body, { timestamp: '1602512112' });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const ts = nowSeconds();
    const res = await send(JSON.stringify(failedEvent), { timestamp: ts, signature: sign(body, ts) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const ts = nowSeconds();
    const res = await send(body, { timestamp: ts, signature: sign(body, ts, 'wrong_secret') });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await send(body, { signature: 'not-hex' });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature header is missing', async () => {
    const res = await send(body, { signature: null });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the timestamp header is missing', async () => {
    const res = await send(body, { timestamp: null, signature: sign(body, '') });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS; });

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
