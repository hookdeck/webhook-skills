const request = require('supertest');
const crypto = require('crypto');

// Set test environment variables before importing app
process.env.BILLIT_WEBHOOK_SECRET = 'test_billit_webhook_secret';
delete process.env.BILLIT_WEBHOOK_TOLERANCE_SECONDS;

const {
  app,
  parseBillitSignature,
  verifyBillitSignature,
  isTimestampFresh,
  describeBillitEvent,
} = require('../src/index');

const secret = process.env.BILLIT_WEBHOOK_SECRET;

// Documented Message webhook ("Sent" status update)
const messagePayload = {
  UpdatedEntityID: 1127664,
  UpdatedEntityType: 'Message',
  WebhookUpdateTypeTC: 'U',
  EntityDetail: {
    OrderMessage: {
      OrderID: 2816799,
      FileID: '4809a574-3887-411b-9792-66e0be48d99c',
      CreationDate: '2026-06-30T16:52:06.21',
      TransportType: 'Peppol',
      Success: true,
      Trials: 0,
      Destination: '0225:127362116_DEMO',
      MessageDirection: 'Outgoing',
    },
    AdditionalMessageInformation: { EInvoiceFlowState: 'Sent' },
  },
};

const nowSeconds = () => String(Math.floor(Date.now() / 1000));

/** hex(HMAC-SHA256(secret, "<t>." + rawBody)) */
function sign(body, timestamp, key = secret) {
  return crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), Buffer.from(body)]))
    .digest('hex');
}

function header(body, timestamp = nowSeconds(), key = secret) {
  return `t=${timestamp},s=${sign(body, timestamp, key)}`;
}

function send(body, { signatureHeader, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/billit').set('Content-Type', contentType);
  const value = signatureHeader === undefined ? header(body) : signatureHeader;
  if (value !== null) req.set('Billit-Signature', value);
  return req.send(body);
}

describe('parseBillitSignature', () => {
  it('splits on "," and then on the first "="', () => {
    expect(parseBillitSignature('t=1657133145,s=abc')).toEqual({ timestamp: '1657133145', signatures: ['abc'] });
  });

  it('rejects missing parts', () => {
    expect(parseBillitSignature(undefined)).toBeNull();
    expect(parseBillitSignature('')).toBeNull();
    expect(parseBillitSignature('s=abc')).toBeNull();
    expect(parseBillitSignature('t=1657133145')).toBeNull();
    expect(parseBillitSignature('t=abc,s=abc')).toBeNull();
  });
});

describe('verifyBillitSignature', () => {
  const ts = '1657133145';
  const body = Buffer.from(JSON.stringify(messagePayload));

  it('accepts a valid signature', () => {
    expect(verifyBillitSignature(body, header(body, ts), secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifyBillitSignature(body, header(body, ts, 'wrong_secret'), secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    expect(verifyBillitSignature(Buffer.from('{}'), header(body, ts), secret)).toBe(false);
  });

  it('rejects a changed timestamp (the timestamp is signed)', () => {
    expect(verifyBillitSignature(body, `t=1657133146,s=${sign(body, ts)}`, secret)).toBe(false);
  });

  it('rejects a missing header or secret', () => {
    expect(verifyBillitSignature(body, undefined, secret)).toBe(false);
    expect(verifyBillitSignature(body, '', secret)).toBe(false);
    expect(verifyBillitSignature(body, header(body, ts), undefined)).toBe(false);
    expect(verifyBillitSignature(body, header(body, ts), '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    expect(verifyBillitSignature(body, `t=${ts},s=${sig.slice(0, -1)}`, secret)).toBe(false); // short
    expect(verifyBillitSignature(body, `t=${ts},s=${sig}00`, secret)).toBe(false); // long
    expect(verifyBillitSignature(body, `t=${ts},s=${sig.slice(0, 63)}g`, secret)).toBe(false); // not hex
    expect(verifyBillitSignature(body, `t=${ts},s=sha256=${sig}`, secret)).toBe(false); // prefix
    expect(verifyBillitSignature(body, `t=${ts},s=`, secret)).toBe(false); // empty
    expect(verifyBillitSignature(body, sig, secret)).toBe(false); // bare digest
  });

  it('accepts uppercase hex (hex is case-insensitive)', () => {
    expect(verifyBillitSignature(body, `t=${ts},s=${sign(body, ts).toUpperCase()}`, secret)).toBe(true);
  });

  it('accepts a header with a space after the comma', () => {
    expect(verifyBillitSignature(body, `t=${ts}, s=${sign(body, ts)}`, secret)).toBe(true);
  });

  it('accepts when any of several s= values matches', () => {
    expect(verifyBillitSignature(body, `t=${ts},s=${'0'.repeat(64)},s=${sign(body, ts)}`, secret)).toBe(true);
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

describe('describeBillitEvent', () => {
  it('reads the documented Message payload', () => {
    expect(describeBillitEvent(messagePayload)).toEqual({
      entityType: 'Message',
      updateType: 'U',
      entityId: 1127664,
      orderId: 2816799,
      flowState: 'Sent',
    });
  });

  it('falls back to EntityType / OrderID', () => {
    const result = describeBillitEvent({ OrderID: 12345, EntityType: 'Order' });
    expect(result.entityType).toBe('Order');
    expect(result.entityId).toBe(12345);
  });
});

describe('POST /webhooks/billit', () => {
  const body = JSON.stringify(messagePayload);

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
    const raw = '{ "UpdatedEntityID": 1,  "UpdatedEntityType": "Message", "WebhookUpdateTypeTC": "I", "Note": "Liège" }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await send(body, { signatureHeader: header(body, '1657133145') });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await send(body.replace('Sent', 'Refused'), { signatureHeader: header(body) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const res = await send(body, { signatureHeader: header(body, nowSeconds(), 'wrong_secret') });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed header', async () => {
    const res = await send(body, { signatureHeader: 'not-a-signature' });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the Billit-Signature header is missing', async () => {
    const res = await send(body, { signatureHeader: null });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it.each([
    ['Order', 'I'], ['Order', 'U'], ['Order', 'D'],
    ['Message', 'I'], ['Message', 'U'], ['Something', 'I'],
  ])('acknowledges %s/%s', async (entityType, updateType) => {
    const res = await send(JSON.stringify({
      ...messagePayload,
      UpdatedEntityType: entityType,
      WebhookUpdateTypeTC: updateType,
    }));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.BILLIT_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.BILLIT_WEBHOOK_TOLERANCE_SECONDS; });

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
