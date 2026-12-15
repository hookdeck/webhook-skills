const request = require('supertest');
const crypto = require('crypto');

// Canonical base64 test keys, made with `openssl rand -base64 32`.
// (Zocdoc's docs example key g9Y9...3zR= is not canonical base64; don't use it.)
const SHARED_KEY = '282q55MClpuv10ajgXmjtikD22WNFF7/VsVZyhps4ic=';
const OTHER_KEY = 'caBoFYJqQQk1NznK7AmTV98O+lwIe0rBYif/pHe3qZ4=';

// Set test environment variables before importing app
process.env.ZOCDOC_WEBHOOK_SECRET = SHARED_KEY;
delete process.env.ZOCDOC_WEBHOOK_TOLERANCE_SECONDS;

const { app, decodeZocdocKey, verifyZocdocSignature, isTimestampFresh } = require('../src/index');

const key = Buffer.from(SHARED_KEY, 'base64');

// Doc example payloads
const appointmentPayload = {
  data: {
    appointment_data: {
      appointment_id: '62g4ar44-1yv9-0931-dl3t-e9c2174kks09',
      appointment_updated_timestamp: '2023-06-14T17:06:54.9430804Z',
      appointment_update_type: 'updated',
      changed_attributes: [
        { attribute_path: 'appointment.start_time' },
        { attribute_path: 'patient.uploaded_attachments', attachment_type: 'id_card' },
      ],
    },
    data_type: 'appointment_data',
  },
  event_type: 'appointment_updated',
  webhook_timestamp: '2023-06-14T17:08:54.9430839Z',
};
const insurancePayload = {
  event_id: 'evt_4f2c8a91d0b34e6f8a1c7d5e9b0f2a63',
  event_type: 'insurance_plans_updated',
  event_time_utc: '2026-01-15T14:30:00Z',
  changed_entities: [
    { insurance_plan_id: 'ip_5432', changed_attributes: [{ attribute_path: 'insurance_plan.name' }] },
  ],
};

/** base64(HMAC-SHA256(base64-decoded key, "<timestamp>.<raw body>")) */
function sign(body, timestamp, sharedKey = SHARED_KEY) {
  return crypto
    .createHmac('sha256', Buffer.from(sharedKey, 'base64'))
    .update(`${timestamp}.`)
    .update(Buffer.from(body))
    .digest('base64');
}

const nowSeconds = () => String(Math.floor(Date.now() / 1000));

function send(body, { timestamp = nowSeconds(), signature, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/zocdoc').set('Content-Type', contentType);
  if (signature !== null) {
    req.set('webhook-signature', signature ?? `v1:${sign(body, timestamp ?? '')}`);
  }
  if (timestamp !== null) req.set('webhook-timestamp', timestamp);
  return req.send(body);
}

describe('decodeZocdocKey', () => {
  it('decodes a canonical base64 key', () => {
    expect(decodeZocdocKey(SHARED_KEY)).toEqual(key);
    expect(decodeZocdocKey(SHARED_KEY.replace(/=+$/, ''))).toEqual(key); // unpadded is fine
  });

  it('trims leading/trailing whitespace before the canonical check', () => {
    expect(decodeZocdocKey(`${SHARED_KEY}\n`)).toEqual(key);
    expect(decodeZocdocKey(`  ${SHARED_KEY}\r\n`)).toEqual(key);
    expect(decodeZocdocKey('   ')).toBeNull();
    expect(decodeZocdocKey(`${SHARED_KEY.slice(0, 10)} ${SHARED_KEY.slice(10)}`)).toBeNull(); // inner space
  });

  it("rejects the non-canonical example key from Zocdoc's docs", () => {
    expect(decodeZocdocKey('g9Y9hjTUk9KKH7ffBRbtRmJYo2OISsdMK4flbfDa3zR=')).toBeNull();
  });

  it('rejects missing, empty or non-base64 keys', () => {
    expect(decodeZocdocKey(undefined)).toBeNull();
    expect(decodeZocdocKey('')).toBeNull();
    expect(decodeZocdocKey('not base64!')).toBeNull();
    expect(decodeZocdocKey('abc-_def')).toBeNull(); // base64url alphabet
  });
});

describe('verifyZocdocSignature', () => {
  const ts = '1686772989';
  const body = Buffer.from(JSON.stringify(appointmentPayload));

  it('matches a fixed vector (computed independently in Node and Python)', () => {
    // Zocdoc publishes no test vector; this one guards against drift between examples.
    const raw = Buffer.from(
      '{"event_type":"appointment_updated","data":{"data_type":"appointment_data","appointment_data":' +
      '{"appointment_id":"62g4ar44-1yv9-0931-dl3t-e9c2174kks09","appointment_update_type":"cancelled"}}}'
    );
    const header = 'v1:xF3wWeZlcbfuUf6Rm/9lL4STsTAEIg2CMvI9p2DShVo=';
    expect(verifyZocdocSignature(raw, header, '1686772989', key)).toBe(true);
  });

  it('accepts a valid v1 signature', () => {
    expect(verifyZocdocSignature(body, `v1:${sign(body, ts)}`, ts, key)).toBe(true);
  });

  it('accepts when any entry of a v1;v2 list matches', () => {
    const good = sign(body, ts);
    const bad = sign(body, ts, OTHER_KEY);
    expect(verifyZocdocSignature(body, `v1:${good};v2:${good}`, ts, key)).toBe(true);
    expect(verifyZocdocSignature(body, `v1:${bad};v2:${good}`, ts, key)).toBe(true);
    expect(verifyZocdocSignature(body, `v1:${bad};v2:${bad}`, ts, key)).toBe(false);
  });

  it('rejects a signature made with another key', () => {
    expect(verifyZocdocSignature(body, `v1:${sign(body, ts, OTHER_KEY)}`, ts, key)).toBe(false);
  });

  it('rejects a signature keyed with the key text instead of its decoded bytes', () => {
    const wrong = crypto.createHmac('sha256', SHARED_KEY).update(`${ts}.`).update(body).digest('base64');
    expect(verifyZocdocSignature(body, `v1:${wrong}`, ts, key)).toBe(false);
  });

  it('rejects a different timestamp or tampered body', () => {
    expect(verifyZocdocSignature(body, `v1:${sign(body, ts)}`, '1686772990', key)).toBe(false);
    expect(verifyZocdocSignature(Buffer.from('{}'), `v1:${sign(body, ts)}`, ts, key)).toBe(false);
  });

  it('rejects missing signature, timestamp or key', () => {
    const header = `v1:${sign(body, ts)}`;
    expect(verifyZocdocSignature(body, undefined, ts, key)).toBe(false);
    expect(verifyZocdocSignature(body, '', ts, key)).toBe(false);
    expect(verifyZocdocSignature(body, header, undefined, key)).toBe(false);
    expect(verifyZocdocSignature(body, header, '', key)).toBe(false);
    expect(verifyZocdocSignature(body, header, ts, null)).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    expect(verifyZocdocSignature(body, sig, ts, key)).toBe(false); // no version prefix
    expect(verifyZocdocSignature(body, `v1=${sig}`, ts, key)).toBe(false); // wrong separator
    expect(verifyZocdocSignature(body, `v1:${sig.slice(0, -1)}`, ts, key)).toBe(false); // short
    expect(verifyZocdocSignature(body, `v1:${sig.replace(/=$/, '')}`, ts, key)).toBe(false); // unpadded
    expect(verifyZocdocSignature(body, `v1:${sig.slice(0, 43)}!`, ts, key)).toBe(false);
    expect(verifyZocdocSignature(body, `v1:${sig},v2:${sig}`, ts, key)).toBe(false); // comma list
    expect(verifyZocdocSignature(body, ` v1:${sig}`, ts, key)).toBe(false); // not trimmed
    expect(verifyZocdocSignature(body, `v1:${sig.toLowerCase()}`, ts, key)).toBe(false);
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

describe('POST /webhooks/zocdoc', () => {
  const body = JSON.stringify(appointmentPayload);

  it('returns 200 for a valid webhook', async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('accepts the documented v1;v2 header format', async () => {
    const ts = nowSeconds();
    const sig = sign(body, ts);
    const res = await send(body, { timestamp: ts, signature: `v1:${sig};v2:${sig}` });
    expect(res.status).toBe(200);
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies whose whitespace and non-ASCII bytes would not survive re-serialization', async () => {
    const raw = '{ "event_type": "appointment_updated",  "data": {"appointment_data": {"appointment_id": "a1", "note": "héllo"}} }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await send(body, { timestamp: '1686772989' });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const ts = nowSeconds();
    const res = await send(body.replace('updated', 'cancelled'), { timestamp: ts, signature: `v1:${sign(body, ts)}` });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong key', async () => {
    const ts = nowSeconds();
    const res = await send(body, { timestamp: ts, signature: `v1:${sign(body, ts, OTHER_KEY)}` });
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
    const res = await send(body, { timestamp: null, signature: `v1:${sign(body, '')}` });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it.each([
    ['appointment_updated', appointmentPayload],
    ['insurance_plans_updated', insurancePayload],
    ['insurance_carriers_updated', {
      ...insurancePayload,
      event_type: 'insurance_carriers_updated',
      changed_entities: [{ insurance_carrier_id: 'ic_440', changed_attributes: [{ attribute_path: 'insurance_carrier.name' }] }],
    }],
    ['something_new', { event_type: 'something_new' }],
  ])('acknowledges %s', async (_type, payload) => {
    const res = await send(JSON.stringify(payload));
    expect(res.status).toBe(200);
  });

  describe('with a pasted key that has surrounding whitespace', () => {
    afterEach(() => { process.env.ZOCDOC_WEBHOOK_SECRET = SHARED_KEY; });

    it('trims a trailing newline and verifies', async () => {
      process.env.ZOCDOC_WEBHOOK_SECRET = `${SHARED_KEY}\n`;
      const res = await send(body);
      expect(res.status).toBe(200);
    });
  });

  describe('with a misconfigured key', () => {
    afterEach(() => { process.env.ZOCDOC_WEBHOOK_SECRET = SHARED_KEY; });

    it('returns 500 when the key is missing', async () => {
      delete process.env.ZOCDOC_WEBHOOK_SECRET;
      const res = await send(body);
      expect(res.status).toBe(500);
    });

    it("returns 500 for the docs' non-canonical example key", async () => {
      process.env.ZOCDOC_WEBHOOK_SECRET = 'g9Y9hjTUk9KKH7ffBRbtRmJYo2OISsdMK4flbfDa3zR=';
      const res = await send(body);
      expect(res.status).toBe(500);
    });
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.ZOCDOC_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.ZOCDOC_WEBHOOK_TOLERANCE_SECONDS; });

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
