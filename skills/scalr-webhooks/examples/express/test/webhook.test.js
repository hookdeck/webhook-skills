const request = require('supertest');
const crypto = require('crypto');

// Set test environment variables before importing app
process.env.SCALR_WEBHOOK_SECRET = 'test_secret_key';
delete process.env.SCALR_WEBHOOK_TOLERANCE_SECONDS;

const { app, verifyScalrSignature, isDateFresh } = require('../src/index');

const secret = process.env.SCALR_WEBHOOK_SECRET;

// Trimmed from the example payload in Scalr's webhook docs
const runPayload = {
  environment: { id: 'env-u0b83rvjmsjk123', name: 'Research-Development' },
  'event-name': 'run:completed',
  'payload-version': 1,
  run: {
    id: 'run-v0oe5ki1pnaptv123',
    status: 'applied',
    source: 'dashboard-workspace',
    url: 'https://example.scalr.io/v2/e/env-u0b83rvjmsjk123/workspaces/ws-v0oapbepcjdj9d123/runs/run-v0oe5ki1pnaptv123/',
  },
  variables: { some_variable: 'some_value' },
  webhook: { id: 'wh-v0o8vscu2ccgva123', name: 'dev' },
  workspace: { id: 'ws-v0oapbepcjdj9d123', name: 'blue_green' },
};

const FIXED_DATE = 'Tue, 14 Nov 2023 22:13:20 GMT';

/** hex(HMAC-SHA256(secret, rawBody + Date)), no separator */
function sign(body, date, key = secret) {
  return crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(body), Buffer.from(date, 'latin1')]))
    .digest('hex');
}

function send(body, { date = new Date().toUTCString(), signature, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/scalr').set('Content-Type', contentType);
  if (signature !== null) req.set('X-Signature', signature ?? sign(body, date ?? ''));
  if (date !== null) req.set('Date', date);
  return req.send(body);
}

describe('verifyScalrSignature', () => {
  const body = Buffer.from(JSON.stringify(runPayload));

  it('matches a known answer computed with the algorithm from Scalr\'s Python sample', () => {
    // hmac.new(b'this-is-secret-key', body + date.encode(), hashlib.sha256).hexdigest()
    const raw = Buffer.from('{"event-name":"run:completed"}');
    const expected = '0cbfc74ded5665ffe82f5de8893591d9d2257c35beb3ed77e394ce53f4ec331b';
    expect(verifyScalrSignature(raw, expected, FIXED_DATE, 'this-is-secret-key')).toBe(true);
  });

  it('accepts a valid signature', () => {
    expect(verifyScalrSignature(body, sign(body, FIXED_DATE), FIXED_DATE, secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifyScalrSignature(body, sign(body, FIXED_DATE, 'wrong_secret'), FIXED_DATE, secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    expect(verifyScalrSignature(Buffer.from('{}'), sign(body, FIXED_DATE), FIXED_DATE, secret)).toBe(false);
  });

  it('rejects a different Date header', () => {
    expect(verifyScalrSignature(body, sign(body, FIXED_DATE), 'Tue, 14 Nov 2023 22:13:21 GMT', secret)).toBe(false);
  });

  it('rejects the Date placed before the body, or with a separator', () => {
    const before = crypto.createHmac('sha256', secret).update(FIXED_DATE + body.toString()).digest('hex');
    const dotted = crypto.createHmac('sha256', secret).update(body.toString() + '.' + FIXED_DATE).digest('hex');
    expect(verifyScalrSignature(body, before, FIXED_DATE, secret)).toBe(false);
    expect(verifyScalrSignature(body, dotted, FIXED_DATE, secret)).toBe(false);
  });

  it('rejects missing signature, Date or secret', () => {
    const sig = sign(body, FIXED_DATE);
    expect(verifyScalrSignature(body, undefined, FIXED_DATE, secret)).toBe(false);
    expect(verifyScalrSignature(body, '', FIXED_DATE, secret)).toBe(false);
    expect(verifyScalrSignature(body, sig, undefined, secret)).toBe(false);
    expect(verifyScalrSignature(body, sig, '', secret)).toBe(false);
    expect(verifyScalrSignature(body, sig, FIXED_DATE, undefined)).toBe(false);
    expect(verifyScalrSignature(body, sig, FIXED_DATE, '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, FIXED_DATE);
    expect(verifyScalrSignature(body, sig.slice(0, -1), FIXED_DATE, secret)).toBe(false); // short
    expect(verifyScalrSignature(body, sig + '0', FIXED_DATE, secret)).toBe(false); // long
    expect(verifyScalrSignature(body, sig.slice(0, 63) + 'g', FIXED_DATE, secret)).toBe(false); // not hex
    expect(verifyScalrSignature(body, 'sha256=' + sig, FIXED_DATE, secret)).toBe(false); // prefix
    expect(verifyScalrSignature(body, sig.toUpperCase(), FIXED_DATE, secret)).toBe(false); // Scalr sends lowercase
    expect(verifyScalrSignature(body, 'é'.repeat(64), FIXED_DATE, secret)).toBe(false);
  });
});

describe('isDateFresh', () => {
  const now = Date.parse(FIXED_DATE);

  it('is off by default', () => {
    expect(isDateFresh('Mon, 01 Jan 2001 00:00:00 GMT', undefined, now)).toBe(true);
    expect(isDateFresh('Mon, 01 Jan 2001 00:00:00 GMT', 0, now)).toBe(true);
    expect(isDateFresh('Mon, 01 Jan 2001 00:00:00 GMT', NaN, now)).toBe(true);
  });

  it('parses the RFC 7231 Date when enabled', () => {
    expect(isDateFresh(new Date(now - 299000).toUTCString(), 300, now)).toBe(true);
    expect(isDateFresh(new Date(now - 301000).toUTCString(), 300, now)).toBe(false);
    expect(isDateFresh(new Date(now + 301000).toUTCString(), 300, now)).toBe(false);
  });

  it('rejects other date formats when enabled', () => {
    expect(isDateFresh('2023-11-14T22:13:20Z', 300, now)).toBe(false);
    expect(isDateFresh(String(now / 1000), 300, now)).toBe(false);
    expect(isDateFresh('not a date', 300, now)).toBe(false);
  });
});

describe('POST /webhooks/scalr', () => {
  const body = JSON.stringify(runPayload);

  it('returns 200 for a valid webhook', async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies whose whitespace and non-ASCII bytes would not survive re-serialization', async () => {
    const raw = '{ "event-name": "run:completed",  "run": { "id": "run-1", "message": "déployé" } }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts an old Date header by default (retries and replays)', async () => {
    const res = await send(body, { date: FIXED_DATE });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const date = new Date().toUTCString();
    const res = await send(body.replace('applied', 'errored'), { date, signature: sign(body, date) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const date = new Date().toUTCString();
    const res = await send(body, { date, signature: sign(body, date, 'wrong_secret') });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await send(body, { signature: 'not-hex' });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the X-Signature header is missing', async () => {
    const res = await send(body, { signature: null });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the Date header is missing', async () => {
    const res = await send(body, { date: null, signature: sign(body, '') });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it.each(['run:completed', 'run:errored', 'run:needs_attention', 'something:new'])(
    'acknowledges %s',
    async (eventName) => {
      const res = await send(JSON.stringify({ ...runPayload, 'event-name': eventName }));
      expect(res.status).toBe(200);
    }
  );

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.SCALR_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.SCALR_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh Date header', async () => {
      const res = await send(body);
      expect(res.status).toBe(200);
    });

    it('rejects a stale Date header even when correctly signed', async () => {
      const res = await send(body, { date: new Date(Date.now() - 3600 * 1000).toUTCString() });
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
