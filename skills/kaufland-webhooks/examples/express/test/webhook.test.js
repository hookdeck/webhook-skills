const crypto = require('crypto');
const request = require('supertest');

// Synthetic 64-character Seller API secret key and the callback URL registered with Kaufland
const SECRET = '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0';
const CALLBACK_URL = 'https://example.com/webhooks/kaufland';
process.env.KAUFLAND_SECRET_KEY = SECRET;
process.env.KAUFLAND_CALLBACK_URL = CALLBACK_URL;

const { app, signKauflandRequest, verifyKauflandNotification } = require('../src/index');

// Notification bodies from Kaufland's push notification docs
const orderNew = {
  event_name: 'order_new',
  resource: '/orders/123456789/',
  id_message: '393b6341da2bbeb7bdb27c579fe4b4eb',
  storefront: 'de',
  payload: [],
};
const itemUnitChanged = {
  event_name: 'item_unit_changed',
  resource: '/units/123456789/',
  id_message: '393b6341da2bbeb7bdb27c579fe4b4eb',
  storefront: 'de',
  payload: { id_unit: 123456789, id_item: 123456, condition: 'new', amount: 1, price: 123 },
};
const buyBoxChanged = {
  event_name: 'buy_box_changed',
  resource: '/buybox?id_product=362524873&condition=new',
  id_message: 'b8f3d2e7a4c9b6f3a8d2c9e1b4a7f6d3',
  storefront: 'de',
  payload: { buy_box_change: 'won', id_product: 362524873, condition: 'new' },
};

const TIMESTAMP = '1432815691';

// Kaufland signs: hex HMAC-SHA256(key, "POST\n" + callback URL + "\n" + body + "\n" + timestamp)
function sign(body, { url = CALLBACK_URL, timestamp = TIMESTAMP, secret = SECRET, method = 'POST' } = {}) {
  return crypto.createHmac('sha256', secret).update(`${method}\n${url}\n${body}\n${timestamp}`).digest('hex');
}

function send(rawBody, { signature = sign(rawBody), timestamp = TIMESTAMP, contentType = 'application/json' } = {}) {
  let req = request(app).post('/webhooks/kaufland').set('Content-Type', contentType);
  if (timestamp !== null) req = req.set('Shop-Timestamp', timestamp);
  if (signature !== null) req = req.set('Shop-Signature', signature);
  return req.send(rawBody);
}

describe('signKauflandRequest', () => {
  it("matches Kaufland's published API-signing example", () => {
    const signature = signKauflandRequest(
      'POST',
      'https://sellerapi.kaufland.com/v2/units/',
      '',
      1411055926,
      'a7d0cb1da1ddbc86c96ee5fedd341b7d8ebfbb2f5c83cfe0909f4e57f05dd403'
    );
    expect(signature).toBe('da0b65f51c0716c1d3fa658b7eaf710583630a762a98c9af8e9b392bd9df2e2a');
  });
});

describe('Kaufland subscription check', () => {
  it('echoes the challenge', async () => {
    const challenge = 'dd4aeae00158dc91de38585805ad7410d79b4237f4928e6e466934284f638430';
    const res = await request(app).get('/webhooks/kaufland').query({ mode: 'subscribe', challenge });
    expect(res.status).toBe(200);
    expect(res.text).toBe(challenge);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
  });

  it('rejects other GET requests', async () => {
    expect((await request(app).get('/webhooks/kaufland')).status).toBe(400);
    expect((await request(app).get('/webhooks/kaufland').query({ mode: 'other', challenge: 'x' })).status).toBe(400);
    expect((await request(app).get('/webhooks/kaufland?mode=subscribe&challenge=a&challenge=b')).status).toBe(400);
  });
});

describe('Kaufland notification verification', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env.KAUFLAND_SECRET_KEY = SECRET;
    process.env.KAUFLAND_CALLBACK_URL = CALLBACK_URL;
  });

  it('accepts an order_new notification with a valid signature', async () => {
    const res = await send(JSON.stringify(orderNew));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith('order_new: fetch /orders/123456789/ (de)');
  });

  it('reads the payload of item_unit_* and buy_box_changed events', async () => {
    expect((await send(JSON.stringify(itemUnitChanged))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('item_unit_changed: unit 123456789 amount 1');
    expect((await send(JSON.stringify(buyBoxChanged))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('buy_box_changed: product 362524873 won');
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    const raw = '{\n  "event_name": "order_new",  "resource": "/orders/1/", "note": "Größe ☃"\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type and logs unknown events', async () => {
    const res = await send(JSON.stringify({ event_name: 'category_changed' }), { contentType: 'text/plain' });
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled Kaufland event: category_changed');
  });

  it('rejects missing signature or timestamp headers with 401', async () => {
    const raw = JSON.stringify(orderNew);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { timestamp: null })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    const raw = JSON.stringify(orderNew);
    expect((await send(raw, { signature: sign(raw, { secret: 'a'.repeat(64) }) })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const raw = JSON.stringify(orderNew);
    expect((await send(raw.replace('123456789', '987654321'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects a signature for another timestamp, method or URL', async () => {
    const raw = JSON.stringify(orderNew);
    expect((await send(raw, { timestamp: '1432815692' })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, { method: 'GET' }) })).status).toBe(401);
    // A URL rebuilt from proxy headers (http vs https, another host, a trailing slash) does not match
    for (const url of ['http://example.com/webhooks/kaufland', 'https://localhost:3000/webhooks/kaufland', `${CALLBACK_URL}/`]) {
      expect((await send(raw, { signature: sign(raw, { url }) })).status).toBe(401);
    }
  });

  it('rejects malformed signatures', async () => {
    const raw = JSON.stringify(orderNew);
    const good = sign(raw);
    const base64 = Buffer.from(good, 'hex').toString('base64');
    for (const signature of [good.toUpperCase(), good.slice(0, -1), `${good}0`, `sha256=${good}`, base64, '']) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('rejects a timestamp that is not digits only', async () => {
    const raw = JSON.stringify(orderNew);
    for (const timestamp of ['1.4e9', '-1432815691', '0x5567', '']) {
      expect((await send(raw, { timestamp, signature: sign(raw, { timestamp }) })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON or a non-object body with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
    expect((await send('[1,2]')).status).toBe(400);
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    const weird = { event_name: 'item_unit_new', resource: 7, payload: { id_unit: { x: 1 }, amount: [] } };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
  });

  it('returns 500 when the secret key or callback URL is not configured', async () => {
    delete process.env.KAUFLAND_SECRET_KEY;
    expect((await send(JSON.stringify(orderNew))).status).toBe(500);
    process.env.KAUFLAND_SECRET_KEY = SECRET;
    delete process.env.KAUFLAND_CALLBACK_URL;
    expect((await send(JSON.stringify(orderNew))).status).toBe(500);
  });
});

describe('verifyKauflandNotification', () => {
  it('returns { valid, error } without throwing on bad input', () => {
    const rawBody = Buffer.from('{}');
    const args = { rawBody, timestamp: TIMESTAMP, callbackUrl: CALLBACK_URL, secretKey: SECRET };
    expect(verifyKauflandNotification({ ...args, signature: sign('{}') })).toEqual({ valid: true });
    expect(verifyKauflandNotification({ ...args, signature: ['a'] }).valid).toBe(false);
    expect(verifyKauflandNotification({ ...args, signature: undefined }).error).toMatch(/Shop-Signature/);
  });
});
