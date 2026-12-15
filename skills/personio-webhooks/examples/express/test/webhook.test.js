const request = require('supertest');
const crypto = require('crypto');

// Personio-generated secrets are 64 lowercase hex characters, used verbatim as the key
const secret = 'b7c1e0f4a9d3268e5f0a7b1c4d9e2f6083a5c7e9b1d3f5a7c9e1b3d5f7a9c1e3';
process.env.PERSONIO_WEBHOOK_SECRET = secret;
delete process.env.PERSONIO_WEBHOOK_TOLERANCE_SECONDS;

const { app, verifyPersonioSignature, isTimestampFresh } = require('../src/index');

// Personio's published test vector (developer.personio.de/reference/webhooks)
const VECTOR = {
  secret: '5e54aea2f2746789e0a569d6208f2cf40944b3ba262f344628816bd8ea20dc28',
  timestamp: '2026-06-24T15:00:00Z',
  body: '{"event":"ping"}',
  signature: 'a8bf1302902ef5eb7e215be6609aa86462adeb7cbc378811801fea691e0f064d',
};

// Doc example payload (person.created)
const personPayload = {
  company_id: '121315',
  occurred_at: '2024-02-05T18:07:02.069Z',
  payload: { person: { id: '343536' } },
  meta: {},
  event_name: 'person.created',
};

/** hex(HMAC-SHA256(secret, `${timestamp}.${rawBody}`)) */
function sign(body, timestamp, key = secret) {
  return crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), Buffer.from(body)]))
    .digest('hex');
}

function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function send(body, { timestamp = nowIso(), signature, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/personio').set('Content-Type', contentType);
  if (signature !== null) req.set('X-Personio-Webhook-Signature', signature ?? sign(body, timestamp ?? ''));
  if (timestamp !== null) req.set('X-Personio-Webhook-Timestamp', timestamp);
  return req.send(body);
}

describe('verifyPersonioSignature', () => {
  const ts = '2026-06-24T15:00:00Z';
  const body = Buffer.from(JSON.stringify(personPayload));

  it("matches Personio's published test vector", () => {
    expect(sign(VECTOR.body, VECTOR.timestamp, VECTOR.secret)).toBe(VECTOR.signature);
    expect(
      verifyPersonioSignature(Buffer.from(VECTOR.body), VECTOR.signature, VECTOR.timestamp, VECTOR.secret)
    ).toBe(true);
  });

  it('accepts a valid signature', () => {
    expect(verifyPersonioSignature(body, sign(body, ts), ts, secret)).toBe(true);
  });

  it('accepts when any entry of a rotation list matches', () => {
    const other = sign(body, ts, 'retiring-secret-value-0123456789abcdef');
    expect(verifyPersonioSignature(body, `${other},${sign(body, ts)}`, ts, secret)).toBe(true);
    expect(verifyPersonioSignature(body, `${sign(body, ts)},${other}`, ts, secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifyPersonioSignature(body, sign(body, ts, 'other'), ts, secret)).toBe(false);
  });

  it('rejects a different timestamp', () => {
    expect(verifyPersonioSignature(body, sign(body, ts), '2026-06-24T15:00:01Z', secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    expect(verifyPersonioSignature(Buffer.from('{}'), sign(body, ts), ts, secret)).toBe(false);
  });

  it('uses the secret verbatim, not hex-decoded', () => {
    const decodedKey = Buffer.from(VECTOR.secret, 'hex');
    const wrong = crypto
      .createHmac('sha256', decodedKey)
      .update(`${VECTOR.timestamp}.${VECTOR.body}`)
      .digest('hex');
    expect(
      verifyPersonioSignature(Buffer.from(VECTOR.body), wrong, VECTOR.timestamp, VECTOR.secret)
    ).toBe(false);
  });

  it('rejects missing signature, timestamp or secret', () => {
    const sig = sign(body, ts);
    expect(verifyPersonioSignature(body, undefined, ts, secret)).toBe(false);
    expect(verifyPersonioSignature(body, '', ts, secret)).toBe(false);
    expect(verifyPersonioSignature(body, sig, undefined, secret)).toBe(false);
    expect(verifyPersonioSignature(body, sig, '', secret)).toBe(false);
    expect(verifyPersonioSignature(body, sig, ts, undefined)).toBe(false);
    expect(verifyPersonioSignature(body, sig, ts, '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    expect(verifyPersonioSignature(body, sig.slice(0, -1), ts, secret)).toBe(false); // short
    expect(verifyPersonioSignature(body, sig + '0', ts, secret)).toBe(false); // long
    expect(verifyPersonioSignature(body, sig.toUpperCase(), ts, secret)).toBe(false); // not lowercase
    expect(verifyPersonioSignature(body, 'sha256=' + sig, ts, secret)).toBe(false); // prefix
    expect(verifyPersonioSignature(body, ' ' + sig, ts, secret)).toBe(false); // whitespace
    expect(verifyPersonioSignature(body, 'z'.repeat(64), ts, secret)).toBe(false); // not hex
    expect(verifyPersonioSignature(body, ',', ts, secret)).toBe(false); // empty entries
  });

  it('uses the timestamp header exactly as received', () => {
    const reformatted = '2026-06-24T15:00:00.000Z'; // same instant, different string
    expect(verifyPersonioSignature(body, sign(body, ts), reformatted, secret)).toBe(false);
  });
});

describe('isTimestampFresh', () => {
  const now = Date.parse('2026-06-24T15:00:00Z');

  it('is off by default', () => {
    expect(isTimestampFresh('2020-01-01T00:00:00Z', undefined, now)).toBe(true);
    expect(isTimestampFresh('2020-01-01T00:00:00Z', 0, now)).toBe(true);
    expect(isTimestampFresh('2020-01-01T00:00:00Z', NaN, now)).toBe(true);
  });

  it('checks the ISO-8601 timestamp when enabled', () => {
    expect(isTimestampFresh('2026-06-24T14:55:01Z', 300, now)).toBe(true);
    expect(isTimestampFresh('2026-06-24T14:54:59Z', 300, now)).toBe(false);
    expect(isTimestampFresh('2026-06-24T15:05:01Z', 300, now)).toBe(false);
    expect(isTimestampFresh('1782313200', 300, now)).toBe(false);
    expect(isTimestampFresh('2026-06-24T15:00:00+00:00', 300, now)).toBe(false);
  });
});

describe('POST /webhooks/personio', () => {
  const body = JSON.stringify(personPayload);

  it('returns 200 for a valid webhook', async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it("returns 200 for Personio's published test vector", async () => {
    const previous = process.env.PERSONIO_WEBHOOK_SECRET;
    process.env.PERSONIO_WEBHOOK_SECRET = VECTOR.secret;
    try {
      const res = await send(VECTOR.body, { timestamp: VECTOR.timestamp, signature: VECTOR.signature });
      expect(res.status).toBe(200);
    } finally {
      process.env.PERSONIO_WEBHOOK_SECRET = previous;
    }
  });

  it('returns 200 during a rotation when either secret verifies', async () => {
    const ts = nowIso();
    const res = await send(body, { timestamp: ts, signature: `${sign(body, ts, 'new-secret')},${sign(body, ts)}` });
    expect(res.status).toBe(200);
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies whose whitespace and non-ASCII bytes would not survive re-serialization', async () => {
    const raw = '{ "company_id": "121315",  "event_name": "person.updated", "payload": {"person": {"id": "343536"}}, "note": "Müller" }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await send(body, { timestamp: '2024-02-05T18:07:02Z' });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const ts = nowIso();
    const res = await send(body.replace('343536', '999999'), { timestamp: ts, signature: sign(body, ts) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const ts = nowIso();
    const res = await send(body, { timestamp: ts, signature: sign(body, ts, 'wrong-secret') });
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

  it.each([
    'person.created', 'person.updated', 'person.deleted',
    'employment.created', 'employment.updated', 'employment.updated.cost-centers',
    'employment.deleted', 'employment.started', 'employment.terminated',
    'absence-period.created', 'absence-period.updated.status', 'absence-period.updated.timerange',
    'absence-period.deleted', 'attendance-period.created', 'attendance-period.updated',
    'attendance-period.deleted', 'document.created', 'document.updated', 'document.deleted',
    'document.signed', 'ping', 'something.new',
  ])('acknowledges %s', async (event_name) => {
    const res = await send(JSON.stringify({ ...personPayload, event_name }));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.PERSONIO_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.PERSONIO_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await send(body);
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const stale = new Date(Date.now() - 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      const res = await send(body, { timestamp: stale });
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
