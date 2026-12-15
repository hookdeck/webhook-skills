const request = require('supertest');
const crypto = require('crypto');

// Set test environment variables before importing app.
// Rootly generates the endpoint's signing secret; any string works for tests.
process.env.ROOTLY_WEBHOOK_SECRET = 'rootly_test_secret';
delete process.env.ROOTLY_WEBHOOK_TOLERANCE_SECONDS;

const {
  app,
  parseRootlySignature,
  verifyRootlySignature,
  isTimestampFresh,
} = require('../src/index');

const secret = process.env.ROOTLY_WEBHOOK_SECRET;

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

/** hex(HMAC-SHA256(secret, t + rawBody)), no separator */
function sign(body, timestamp, key = secret) {
  return crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(timestamp, 'utf8'), Buffer.from(body)]))
    .digest('hex');
}

function header(body, timestamp = String(Math.floor(Date.now() / 1000)), key = secret) {
  return `t=${timestamp},v1=${sign(body, timestamp, key)}`;
}

function send(body, { signatureHeader, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/rootly').set('Content-Type', contentType);
  const value = signatureHeader === undefined ? header(body) : signatureHeader;
  if (value !== null) req.set('X-Rootly-Signature', value);
  return req.send(body);
}

describe('fixed vector', () => {
  // Computed independently with:
  // printf '%s' '1700000000{"event":{"id":"9839c4ca-5e7b-416d-ad95-d09ae0c8eead","type":"incident.created"}}' \
  //   | openssl dgst -sha256 -hmac 'rootly_test_secret' -hex
  const body = Buffer.from('{"event":{"id":"9839c4ca-5e7b-416d-ad95-d09ae0c8eead","type":"incident.created"}}');
  const value = 't=1700000000,v1=2f2165361531673b46e109755cfd26c0b038daaac6e4c3b5705bd2319b9bb985';

  it('verifies', () => {
    expect(verifyRootlySignature(body, value, 'rootly_test_secret')).toBe(true);
  });
});

describe('parseRootlySignature', () => {
  it('parses t and v1', () => {
    expect(parseRootlySignature('t=1492774588,v1=abc')).toEqual({
      timestamp: '1492774588',
      signatures: ['abc'],
    });
  });

  it('collects several v1 values and ignores unknown keys', () => {
    expect(parseRootlySignature('t=1,v0=x,v1=a,v1=b')).toEqual({ timestamp: '1', signatures: ['a', 'b'] });
  });

  it('rejects missing or malformed headers', () => {
    expect(parseRootlySignature(undefined)).toBeNull();
    expect(parseRootlySignature('')).toBeNull();
    expect(parseRootlySignature('v1=abc')).toBeNull(); // no t
    expect(parseRootlySignature('t=123')).toBeNull(); // no v1
    expect(parseRootlySignature('t=abc,v1=abc')).toBeNull(); // non-numeric t
    expect(parseRootlySignature('t=1,t=2,v1=abc')).toBeNull(); // two timestamps
  });
});

describe('verifyRootlySignature', () => {
  const ts = '1700000000';
  const body = Buffer.from(JSON.stringify(incidentPayload));

  it('accepts a valid signature', () => {
    expect(verifyRootlySignature(body, header(body, ts), secret)).toBe(true);
  });

  it('accepts uppercase hex', () => {
    expect(verifyRootlySignature(body, `t=${ts},v1=${sign(body, ts).toUpperCase()}`, secret)).toBe(true);
  });

  it('accepts when any v1 matches', () => {
    expect(verifyRootlySignature(body, `t=${ts},v1=${'0'.repeat(64)},v1=${sign(body, ts)}`, secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifyRootlySignature(body, header(body, ts, 'wrong_secret'), secret)).toBe(false);
  });

  it('rejects a changed timestamp', () => {
    expect(verifyRootlySignature(body, `t=1700000001,v1=${sign(body, ts)}`, secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    expect(verifyRootlySignature(Buffer.from('{}'), header(body, ts), secret)).toBe(false);
  });

  it('rejects a "t.body" signature (Rootly uses no separator)', () => {
    const dotted = crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
    expect(verifyRootlySignature(body, `t=${ts},v1=${dotted}`, secret)).toBe(false);
  });

  it('rejects a missing secret', () => {
    expect(verifyRootlySignature(body, header(body, ts), undefined)).toBe(false);
    expect(verifyRootlySignature(body, header(body, ts), '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    expect(verifyRootlySignature(body, `t=${ts},v1=${sig.slice(0, -1)}`, secret)).toBe(false); // short
    expect(verifyRootlySignature(body, `t=${ts},v1=${sig}00`, secret)).toBe(false); // long
    expect(verifyRootlySignature(body, `t=${ts},v1=${sig.slice(0, 63)}g`, secret)).toBe(false); // not hex
    expect(verifyRootlySignature(body, `t=${ts},v1=sha256=${sig}`, secret)).toBe(false); // prefix
    expect(verifyRootlySignature(body, sig, secret)).toBe(false); // bare digest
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
  const body = JSON.stringify(incidentPayload);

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
    const raw = '{ "event": {"id": "e1", "type": "incident.created"},  "data": {"title": "Café outage"} }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (Hookdeck retries and replays)', async () => {
    const res = await send(body, { signatureHeader: header(body, '1492774588') });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await send(body.replace('Sparkling Frost', 'Tampered'), { signatureHeader: header(body) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for the wrong secret', async () => {
    const res = await send(body, { signatureHeader: header(body, undefined, 'wrong_secret') });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed header', async () => {
    const res = await send(body, { signatureHeader: 'not-a-signature' });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the header is missing', async () => {
    const res = await send(body, { signatureHeader: null });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it.each([
    'incident.created', 'incident.updated', 'incident.mitigated', 'incident.resolved',
    'alert.created', 'incident.cancelled', 'genius_workflow_run.failed', 'something.new',
  ])('acknowledges %s', async (type) => {
    const res = await send(JSON.stringify({ ...incidentPayload, event: { ...incidentPayload.event, type } }));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.ROOTLY_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.ROOTLY_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await send(body);
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const stale = String(Math.floor(Date.now() / 1000) - 3600);
      const res = await send(body, { signatureHeader: header(body, stale) });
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
