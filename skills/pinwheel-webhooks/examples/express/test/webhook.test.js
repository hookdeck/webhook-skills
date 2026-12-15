const request = require('supertest');
const crypto = require('crypto');

// Set test environment variables before importing app.
// The key is the Pinwheel API secret, used as UTF-8 bytes.
process.env.PINWHEEL_WEBHOOK_SECRET = 'test_api_secret';
delete process.env.PINWHEEL_WEBHOOK_TOLERANCE_SECONDS;

const { app, verifyPinwheelSignature, isTimestampFresh } = require('../src/index');

const secret = process.env.PINWHEEL_WEBHOOK_SECRET;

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

/** "v2=" + hex(HMAC-SHA256(key, "v2:" + timestamp + ":" + rawBody)) */
function sign(body, timestamp, key = secret) {
  const message = Buffer.concat([
    Buffer.from(`v2:${timestamp}:`, 'utf8'),
    Buffer.isBuffer(body) ? body : Buffer.from(body),
  ]);
  return 'v2=' + crypto.createHmac('sha256', Buffer.from(key, 'utf8')).update(message).digest('hex');
}

const nowSeconds = () => String(Math.floor(Date.now() / 1000));

function send(body, { timestamp = nowSeconds(), signature, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/pinwheel').set('Content-Type', contentType);
  if (signature !== null) req.set('x-pinwheel-signature', signature ?? sign(body, timestamp ?? ''));
  if (timestamp !== null) req.set('x-timestamp', timestamp);
  return req.send(body);
}

describe('verifyPinwheelSignature', () => {
  const ts = '1609205925';
  const body = Buffer.from(JSON.stringify(switchEvent));

  it('matches a fixed known-answer vector (timestamp 860860860, key TEST_KEY)', () => {
    // Computed independently with openssl
    const raw = Buffer.from('{"event":"income.added","event_id":"5a141122-4235-4fa1-bd76-0628573880b0","payload":{}}');
    const sig = 'v2=5512ea94faaf8239bfe8ecc9472aeb48f870f24a5bc9563703276788fdd7c699';
    expect(verifyPinwheelSignature(raw, sig, '860860860', 'TEST_KEY')).toBe(true);
    expect(verifyPinwheelSignature(raw, sig, '860860861', 'TEST_KEY')).toBe(false);
  });

  it('accepts a valid signature', () => {
    expect(verifyPinwheelSignature(body, sign(body, ts), ts, secret)).toBe(true);
  });

  it('accepts an uppercase hex digest', () => {
    const sig = sign(body, ts);
    expect(verifyPinwheelSignature(body, 'v2=' + sig.slice(3).toUpperCase(), ts, secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifyPinwheelSignature(body, sign(body, ts, 'other'), ts, secret)).toBe(false);
  });

  it('rejects a different timestamp', () => {
    expect(verifyPinwheelSignature(body, sign(body, ts), '1609205926', secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    expect(verifyPinwheelSignature(Buffer.from('{}'), sign(body, ts), ts, secret)).toBe(false);
  });

  it('rejects a message built without the trailing colon', () => {
    const wrong = 'v2=' + crypto.createHmac('sha256', secret).update(Buffer.concat([Buffer.from(`v2:${ts}`), body])).digest('hex');
    expect(verifyPinwheelSignature(body, wrong, ts, secret)).toBe(false);
  });

  it('rejects missing signature, timestamp or secret', () => {
    const sig = sign(body, ts);
    expect(verifyPinwheelSignature(body, undefined, ts, secret)).toBe(false);
    expect(verifyPinwheelSignature(body, '', ts, secret)).toBe(false);
    expect(verifyPinwheelSignature(body, sig, undefined, secret)).toBe(false);
    expect(verifyPinwheelSignature(body, sig, '', secret)).toBe(false);
    expect(verifyPinwheelSignature(body, sig, ts, undefined)).toBe(false);
    expect(verifyPinwheelSignature(body, sig, ts, '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    const hex = sig.slice(3);
    expect(verifyPinwheelSignature(body, hex, ts, secret)).toBe(false); // no prefix
    expect(verifyPinwheelSignature(body, 'v1=' + hex, ts, secret)).toBe(false); // other version
    expect(verifyPinwheelSignature(body, 'V2=' + hex, ts, secret)).toBe(false);
    expect(verifyPinwheelSignature(body, sig.slice(0, -1), ts, secret)).toBe(false); // short
    expect(verifyPinwheelSignature(body, sig + '0', ts, secret)).toBe(false); // long
    expect(verifyPinwheelSignature(body, sig.slice(0, -1) + 'g', ts, secret)).toBe(false); // not hex
    expect(verifyPinwheelSignature(body, `${sig},${sig}`, ts, secret)).toBe(false); // list-like
    expect(verifyPinwheelSignature(body, sig + '\n', ts, secret)).toBe(false);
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

describe('POST /webhooks/pinwheel', () => {
  const body = JSON.stringify(switchEvent);

  it('returns 200 for a valid webhook', async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies whose whitespace, key order and emoji would not survive re-serialization', async () => {
    const raw = '{ "payload": {"account_id": "449e7a5c",  "outcome": "success"}, "event": "income.added", "event_id": "e1", "note": "paid 💸 héllo" }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await send(body, { timestamp: '1609205925' });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const ts = nowSeconds();
    const res = await send(body.replace('full_switch', 'partial_switch'), { timestamp: ts, signature: sign(body, ts) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const ts = nowSeconds();
    const res = await send(body, { timestamp: ts, signature: sign(body, ts, 'wrong_secret') });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await send(body, { signature: 'v2=not-hex' });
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
    'account.added', 'direct_deposit_switch.added', 'income.added', 'employment.added',
    'paystubs.added', 'identity.added', 'something.new',
  ])('acknowledges %s', async (event) => {
    const res = await send(JSON.stringify({ ...switchEvent, event }));
    expect(res.status).toBe(200);
  });

  it('acknowledges an error outcome', async () => {
    const errored = { ...switchEvent, payload: { ...switchEvent.payload, outcome: 'error', error_code: 'x' } };
    const res = await send(JSON.stringify(errored));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.PINWHEEL_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.PINWHEEL_WEBHOOK_TOLERANCE_SECONDS; });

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
