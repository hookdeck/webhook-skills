const crypto = require('crypto');
const request = require('supertest');

// Synthetic secret: Zonos returns the real one once, when the webhook is created
const SECRET = 'test_zonos_webhook_secret';
process.env.ZONOS_WEBHOOK_SECRET = SECRET;

const { app, verifyZonosSignature } = require('../src/index');

const TIMESTAMP = '1723399999123';

// Payloads based on the examples in Zonos's webhook event types guide
const order = {
  id: 'order_8f2c1a',
  mode: 'LIVE',
  type: 'CHECKOUT',
  accountOrderNumber: '1001',
  status: 'OPEN',
  zonosOrderId: '100001',
  orderId: '1234-100001',
  orderStatus: 'IGLOBAL_ORDER_IN_PROCESS',
  currencyCode: 'USD',
  createdAt: 1721751537.104,
};
const shipmentCreated = {
  id: 'shipment_4d1e',
  createdAt: 1758753664.363,
  tracking: { id: 'tracking_1', number: '1Z999AA10123456784', url: 'https://example.com/track' },
  eventType: 'SHIPMENT_CREATED',
};
const returnCreated = { eventType: 'ORDER_RETURN_CREATED', orderReturnId: 'order_return_77' };

// Zonos signs only the raw body: "timestamp=<ms>,hmac=" + base64(HMAC-SHA256(secret, body))
function hmacOf(body, secret = SECRET) {
  return crypto.createHmac('sha256', secret).update(body).digest('base64');
}
function sign(body, { secret = SECRET, timestamp = TIMESTAMP, space = false } = {}) {
  return `timestamp=${timestamp},${space ? ' ' : ''}hmac=${hmacOf(body, secret)}`;
}

function send(rawBody, { signature = sign(rawBody), contentType = 'application/json', path = '/webhooks/zonos' } = {}) {
  let req = request(app).post(path).set('Content-Type', contentType);
  if (signature !== null) req = req.set('zonos-signature', signature);
  return req.send(rawBody);
}

describe('Zonos webhook verification', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('accepts an ORDER_CREATED webhook named by ?type=', async () => {
    const res = await send(JSON.stringify(order), { path: '/webhooks/zonos?type=ORDER_CREATED' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith('ORDER_CREATED: order order_8f2c1a #1001 (OPEN)');
  });

  it('accepts ORDER_STATUS_CHANGED', async () => {
    const raw = JSON.stringify({ ...order, status: 'COMPLETED', orderStatus: 'VENDOR_END_OF_DAY_COMPLETE' });
    expect((await send(raw, { path: '/webhooks/zonos?type=ORDER_STATUS_CHANGED' })).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('ORDER_STATUS_CHANGED: order order_8f2c1a #1001 (COMPLETED)');
  });

  it('reads the signed eventType of shipment and return webhooks', async () => {
    expect((await send(JSON.stringify(shipmentCreated))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('SHIPMENT_CREATED: shipment shipment_4d1e tracking 1Z999AA10123456784');
    expect((await send(JSON.stringify(returnCreated), { path: '/webhooks/zonos?type=ORDER_CREATED' })).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('ORDER_RETURN_CREATED: return order_return_77');
  });

  it('accepts an order webhook without a type and says how to add one', async () => {
    expect((await send(JSON.stringify(order))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Zonos webhook without a type (id order_8f2c1a); add ?type=<WebhookType> to its URL');
  });

  it('accepts the header with or without a space after the comma', async () => {
    const raw = JSON.stringify(shipmentCreated);
    expect((await send(raw, { signature: sign(raw, { space: true }) })).status).toBe(200);
    expect((await send(raw, { signature: sign(raw, { space: false }) })).status).toBe(200);
  });

  it('does not sign the timestamp: any timestamp value verifies', async () => {
    const raw = JSON.stringify(shipmentCreated);
    expect((await send(raw, { signature: sign(raw, { timestamp: '1' }) })).status).toBe(200);
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    const raw = '{\n  "eventType": "SHIPMENT_CANCELED",  "id": "shipment_é ☃"\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type', async () => {
    expect((await send(JSON.stringify(shipmentCreated), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('logs and accepts types it does not handle', async () => {
    expect((await send(JSON.stringify({ eventType: 'ORDER_REFUND_CREATED' }))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled Zonos webhook type: ORDER_REFUND_CREATED');
  });

  it('rejects a missing signature with 401', async () => {
    expect((await send(JSON.stringify(order), { signature: null })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    const raw = JSON.stringify(order);
    expect((await send(raw, { signature: sign(raw, { secret: 'another-secret' }) })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const raw = JSON.stringify(order);
    expect((await send(raw.replace('OPEN', 'CANCELED'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    const raw = JSON.stringify(order);
    const b64 = hmacOf(raw);
    const hex = crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
    const bad = [
      '',
      b64, // no timestamp=
      `hmac=${b64},timestamp=${TIMESTAMP}`, // wrong order
      `timestamp=${TIMESTAMP},  hmac=${b64}`, // two spaces
      `timestamp=${TIMESTAMP};hmac=${b64}`,
      `timestamp=${TIMESTAMP},hmac=${b64.slice(0, -1)}`, // padding dropped
      `timestamp=${TIMESTAMP},hmac=${b64}x`,
      `timestamp=${TIMESTAMP},hmac=${hex}`, // hex, not base64
      `timestamp=${TIMESTAMP},hmac=${'-'.repeat(43)}=`, // URL-safe alphabet
      `timestamp=-1,hmac=${b64}`,
      `timestamp=12a,hmac=${b64}`,
      `timestamp=,hmac=${b64}`,
      'timestamp=1723399999123,hmac=Y2FmZTEyMzQ1Ng==', // the docs' placeholder value: not a SHA-256 digest
    ];
    for (const signature of bad) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
  });

  it('returns 400 when the body is not a JSON object', async () => {
    for (const raw of ['null', '[1,2]', '42', '"text"']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    const weird = [
      { eventType: 'SHIPMENT_CREATED', id: 5, tracking: 'x' },
      { eventType: 7, id: null },
      { eventType: 'not a type', orderReturnId: [] },
    ];
    for (const body of weird) {
      expect((await send(JSON.stringify(body))).status).toBe(200);
    }
  });

  it('returns 500 when the secret is not configured', async () => {
    delete process.env.ZONOS_WEBHOOK_SECRET;
    try {
      expect((await send(JSON.stringify(order))).status).toBe(500);
    } finally {
      process.env.ZONOS_WEBHOOK_SECRET = SECRET;
    }
  });
});

describe('verifyZonosSignature', () => {
  it('handles non-string headers', () => {
    const body = Buffer.from('{"id":"order_1"}');
    expect(verifyZonosSignature(body, sign(body), SECRET)).toBe(true);
    expect(verifyZonosSignature(body, undefined, SECRET)).toBe(false);
    expect(verifyZonosSignature(body, ['a', 'b'], SECRET)).toBe(false);
  });
});
