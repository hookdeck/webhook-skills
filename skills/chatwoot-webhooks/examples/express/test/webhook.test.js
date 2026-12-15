const request = require('supertest');
const crypto = require('crypto');

// Set test environment variables before importing app.
// Chatwoot secrets are 24-character alphanumeric tokens, used as-is (UTF-8).
process.env.CHATWOOT_WEBHOOK_SECRET = 'test_webhook_secret';
delete process.env.CHATWOOT_WEBHOOK_TOLERANCE_SECONDS;

const { app, verifyChatwootSignature, isTimestampFresh } = require('../src/index');

const secret = process.env.CHATWOOT_WEBHOOK_SECRET;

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

/** "sha256=" + hex(HMAC-SHA256(secret, timestamp + "." + rawBody)) */
function sign(body, timestamp, key = secret) {
  return 'sha256=' + crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), Buffer.from(body)]))
    .digest('hex');
}

function nowSeconds() {
  return String(Math.floor(Date.now() / 1000));
}

function send(body, { timestamp = nowSeconds(), signature, contentType = 'application/json', delivery } = {}) {
  const req = request(app).post('/webhooks/chatwoot').set('Content-Type', contentType);
  const sig = signature === undefined ? sign(body, timestamp ?? '') : signature;
  if (sig !== null) req.set('X-Chatwoot-Signature', sig);
  if (timestamp !== null) req.set('X-Chatwoot-Timestamp', timestamp);
  if (delivery) req.set('X-Chatwoot-Delivery', delivery);
  return req.send(body);
}

describe('verifyChatwootSignature', () => {
  const ts = '1700000000';
  const body = Buffer.from(JSON.stringify(messagePayload));

  it('matches a known-answer vector (computed independently with openssl)', () => {
    // printf '%s' '1700000000.{"event":"message_created","id":1,"content":"Hi"}' \
    //   | openssl dgst -sha256 -hmac 'test_webhook_secret' -hex
    const vectorBody = Buffer.from('{"event":"message_created","id":1,"content":"Hi"}');
    const vectorSig = 'sha256=1036ea521283a9286f1d2a68090955573d46ca005dd6ae677e85e3c7e2cdf225';
    expect(verifyChatwootSignature(vectorBody, vectorSig, ts, 'test_webhook_secret')).toBe(true);
  });

  it('accepts a valid signature', () => {
    expect(verifyChatwootSignature(body, sign(body, ts), ts, secret)).toBe(true);
  });

  it('rejects a signature made with the wrong secret', () => {
    expect(verifyChatwootSignature(body, sign(body, ts, 'wrong_secret'), ts, secret)).toBe(false);
  });

  it('rejects a different timestamp', () => {
    expect(verifyChatwootSignature(body, sign(body, ts), '1700000001', secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    const tampered = Buffer.from(JSON.stringify({ ...messagePayload, content: 'Hello' }));
    expect(verifyChatwootSignature(tampered, sign(body, ts), ts, secret)).toBe(false);
  });

  it('rejects missing signature, timestamp or secret', () => {
    const sig = sign(body, ts);
    expect(verifyChatwootSignature(body, undefined, ts, secret)).toBe(false);
    expect(verifyChatwootSignature(body, '', ts, secret)).toBe(false);
    expect(verifyChatwootSignature(body, sig, undefined, secret)).toBe(false);
    expect(verifyChatwootSignature(body, sig, '', secret)).toBe(false);
    expect(verifyChatwootSignature(body, sig, ts, undefined)).toBe(false);
    expect(verifyChatwootSignature(body, sig, ts, '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    const hex = sig.slice('sha256='.length);
    expect(verifyChatwootSignature(body, hex, ts, secret)).toBe(false); // no prefix
    expect(verifyChatwootSignature(body, sig.slice(0, -1), ts, secret)).toBe(false); // short
    expect(verifyChatwootSignature(body, sig + '0', ts, secret)).toBe(false); // long
    expect(verifyChatwootSignature(body, sig.slice(0, -1) + 'g', ts, secret)).toBe(false); // non-hex
    expect(verifyChatwootSignature(body, 'sha256=' + hex.toUpperCase(), ts, secret)).toBe(false);
    expect(verifyChatwootSignature(body, 'sha1=' + hex, ts, secret)).toBe(false);
    expect(verifyChatwootSignature(body, `${sig},${sig}`, ts, secret)).toBe(false);
    expect(verifyChatwootSignature(body, ` ${sig}`, ts, secret)).toBe(false);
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

describe('POST /webhooks/chatwoot', () => {
  const body = JSON.stringify(messagePayload);

  it('returns 200 for a valid webhook', async () => {
    const res = await send(body, { delivery: 'b1c2d3' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies whose whitespace and non-ASCII bytes would not survive re-serialization', async () => {
    const raw = '{ "event": "message_created",  "id": 42, "content": "héllo \\u00e9" }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await send(body, { timestamp: '1700000000' });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const ts = nowSeconds();
    const res = await send(body.replace('"Hi"', '"Bye"'), { timestamp: ts, signature: sign(body, ts) });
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
    const res = await send(body, { timestamp: null, signature: sign(body, '') });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it.each([
    'message_created', 'message_updated', 'conversation_created', 'conversation_updated',
    'conversation_status_changed', 'contact_created', 'webwidget_triggered', 'something_new',
  ])('acknowledges %s', async (event) => {
    const res = await send(JSON.stringify({ ...messagePayload, event }));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.CHATWOOT_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.CHATWOOT_WEBHOOK_TOLERANCE_SECONDS; });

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
