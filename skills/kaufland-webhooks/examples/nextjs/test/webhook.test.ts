import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { GET, POST } from '../app/webhooks/kaufland/route';
import { signKauflandRequest, verifyKauflandNotification } from '../lib/kaufland';

// Synthetic 64-character Seller API secret key and the callback URL registered with Kaufland
const SECRET = '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0';
const CALLBACK_URL = 'https://example.com/webhooks/kaufland';
const TIMESTAMP = '1432815691';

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

// Kaufland signs: hex HMAC-SHA256(key, "POST\n" + callback URL + "\n" + body + "\n" + timestamp)
function sign(body: string, { url = CALLBACK_URL, timestamp = TIMESTAMP, secret = SECRET, method = 'POST' } = {}) {
  return crypto.createHmac('sha256', secret).update(`${method}\n${url}\n${body}\n${timestamp}`).digest('hex');
}

interface Options {
  signature?: string | null;
  timestamp?: string | null;
  contentType?: string;
}

function send(body: string, { signature = sign(body), timestamp = TIMESTAMP, contentType = 'application/json' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (timestamp !== null) headers['shop-timestamp'] = timestamp;
  if (signature !== null) headers['shop-signature'] = signature;
  // The request URL here is localhost: verification must use KAUFLAND_CALLBACK_URL instead
  return POST(new NextRequest('http://localhost:3000/webhooks/kaufland', { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.KAUFLAND_SECRET_KEY = SECRET;
  process.env.KAUFLAND_CALLBACK_URL = CALLBACK_URL;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.KAUFLAND_SECRET_KEY = SECRET;
  process.env.KAUFLAND_CALLBACK_URL = CALLBACK_URL;
});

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
  it('echoes the challenge as text/plain', async () => {
    const challenge = 'dd4aeae00158dc91de38585805ad7410d79b4237f4928e6e466934284f638430';
    const res = await GET(new NextRequest(`http://localhost:3000/webhooks/kaufland?mode=subscribe&challenge=${challenge}`));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(challenge);
    expect(res.headers.get('content-type')).toMatch(/^text\/plain/);
  });

  it('rejects other GET requests', async () => {
    for (const query of ['', '?mode=other&challenge=x', '?mode=subscribe', '?mode=subscribe&challenge=a&challenge=b']) {
      expect((await GET(new NextRequest(`http://localhost:3000/webhooks/kaufland${query}`))).status).toBe(400);
    }
  });
});

describe('Kaufland notification route', () => {
  it('accepts an order_new notification with a valid signature', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(JSON.stringify(orderNew));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith('order_new: fetch /orders/123456789/ (de)');
  });

  it('reads the payload of item_unit_* events', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(itemUnitChanged))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('item_unit_changed: unit 123456789 amount 1');
  });

  it('verifies the exact bytes received and accepts any content type', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send('{\n  "event_name": "order_new",  "note": "Größe ☃"\n}')).status).toBe(200);
    expect((await send(JSON.stringify(orderNew), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects missing headers, a wrong secret and a tampered body with 401', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(orderNew);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { timestamp: null })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, { secret: 'a'.repeat(64) }) })).status).toBe(401);
    expect((await send(raw.replace('123456789', '987654321'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects a signature for another timestamp, method or URL', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(orderNew);
    expect((await send(raw, { timestamp: '1432815692' })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, { method: 'GET' }) })).status).toBe(401);
    for (const url of ['http://localhost:3000/webhooks/kaufland', 'http://example.com/webhooks/kaufland', `${CALLBACK_URL}/`]) {
      expect((await send(raw, { signature: sign(raw, { url }) })).status).toBe(401);
    }
  });

  it('rejects malformed signatures and timestamps', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(orderNew);
    const good = sign(raw);
    for (const signature of [good.toUpperCase(), good.slice(0, -1), `${good}0`, `sha256=${good}`, '']) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
    for (const timestamp of ['1.4e9', '-1432815691', '0x5567']) {
      expect((await send(raw, { timestamp, signature: sign(raw, { timestamp }) })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON or a non-object body with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
    expect((await send('[1,2]')).status).toBe(400);
  });

  it('returns 500 when the secret key or callback URL is not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.KAUFLAND_SECRET_KEY;
    expect((await send(JSON.stringify(orderNew))).status).toBe(500);
    process.env.KAUFLAND_SECRET_KEY = SECRET;
    delete process.env.KAUFLAND_CALLBACK_URL;
    expect((await send(JSON.stringify(orderNew))).status).toBe(500);
  });
});

describe('verifyKauflandNotification', () => {
  it('returns { valid, error } without throwing on bad input', () => {
    const args = { rawBody: Buffer.from('{}'), timestamp: TIMESTAMP, callbackUrl: CALLBACK_URL, secretKey: SECRET };
    expect(verifyKauflandNotification({ ...args, signature: sign('{}') })).toEqual({ valid: true });
    expect(verifyKauflandNotification({ ...args, signature: null }).valid).toBe(false);
  });
});
