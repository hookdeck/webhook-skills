import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/zonos/route';
import { verifyZonosSignature } from '../lib/zonos';

// Synthetic secret: Zonos returns the real one once, when the webhook is created
const SECRET = 'test_zonos_webhook_secret';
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
function hmacOf(body: string | Buffer, secret = SECRET) {
  return crypto.createHmac('sha256', secret).update(body).digest('base64');
}
function sign(body: string | Buffer, { secret = SECRET, timestamp = TIMESTAMP, space = false } = {}) {
  return `timestamp=${timestamp},${space ? ' ' : ''}hmac=${hmacOf(body, secret)}`;
}

interface Options {
  signature?: string | null;
  contentType?: string;
  query?: string;
}

function send(body: string, { signature = sign(body), contentType = 'application/json', query = '' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (signature !== null) headers['zonos-signature'] = signature;
  return POST(new NextRequest(`http://localhost:3000/webhooks/zonos${query}`, { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.ZONOS_WEBHOOK_SECRET = SECRET;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.ZONOS_WEBHOOK_SECRET = SECRET;
});

describe('Zonos webhook route', () => {
  it('accepts an ORDER_CREATED webhook named by ?type=', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(JSON.stringify(order), { query: '?type=ORDER_CREATED' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith('ORDER_CREATED: order order_8f2c1a #1001 (OPEN)');
  });

  it('accepts ORDER_STATUS_CHANGED', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = JSON.stringify({ ...order, status: 'COMPLETED', orderStatus: 'VENDOR_END_OF_DAY_COMPLETE' });
    expect((await send(raw, { query: '?type=ORDER_STATUS_CHANGED' })).status).toBe(200);
    expect(log).toHaveBeenCalledWith('ORDER_STATUS_CHANGED: order order_8f2c1a #1001 (COMPLETED)');
  });

  it('reads the signed eventType of shipment and return webhooks', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(shipmentCreated))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('SHIPMENT_CREATED: shipment shipment_4d1e tracking 1Z999AA10123456784');
    expect((await send(JSON.stringify(returnCreated), { query: '?type=ORDER_CREATED' })).status).toBe(200);
    expect(log).toHaveBeenCalledWith('ORDER_RETURN_CREATED: return order_return_77');
  });

  it('accepts an order webhook without a type and says how to add one', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(order))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Zonos webhook without a type (id order_8f2c1a); add ?type=<WebhookType> to its URL');
  });

  it('accepts the header with or without a space after the comma', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = JSON.stringify(shipmentCreated);
    expect((await send(raw, { signature: sign(raw, { space: true }) })).status).toBe(200);
    expect((await send(raw, { signature: sign(raw, { space: false }) })).status).toBe(200);
  });

  it('does not sign the timestamp: any timestamp value verifies', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = JSON.stringify(shipmentCreated);
    expect((await send(raw, { signature: sign(raw, { timestamp: '1' }) })).status).toBe(200);
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = '{\n  "eventType": "SHIPMENT_CANCELED",  "id": "shipment_é ☃"\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(shipmentCreated), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('logs and accepts types it does not handle', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify({ eventType: 'ORDER_REFUND_CREATED' }))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Unhandled Zonos webhook type: ORDER_REFUND_CREATED');
  });

  it('rejects a missing signature with 401', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await send(JSON.stringify(order), { signature: null })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(order);
    expect((await send(raw, { signature: sign(raw, { secret: 'another-secret' }) })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(order);
    expect((await send(raw.replace('OPEN', 'CANCELED'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(order);
    const b64 = hmacOf(raw);
    const hex = crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
    const bad = [
      '',
      b64,
      `hmac=${b64},timestamp=${TIMESTAMP}`,
      `timestamp=${TIMESTAMP},  hmac=${b64}`,
      `timestamp=${TIMESTAMP};hmac=${b64}`,
      `timestamp=${TIMESTAMP},hmac=${b64.slice(0, -1)}`,
      `timestamp=${TIMESTAMP},hmac=${b64}x`,
      `timestamp=${TIMESTAMP},hmac=${hex}`,
      `timestamp=${TIMESTAMP},hmac=${'-'.repeat(43)}=`,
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
    vi.spyOn(console, 'log').mockImplementation(() => {});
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
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.ZONOS_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(order))).status).toBe(500);
  });
});

describe('verifyZonosSignature', () => {
  it('returns a result object with an error for failures', () => {
    const body = Buffer.from('{"id":"order_1"}');
    expect(verifyZonosSignature(body, sign(body), SECRET)).toEqual({ valid: true });
    expect(verifyZonosSignature(body, null, SECRET).valid).toBe(false);
    expect(verifyZonosSignature(body, 'garbage', SECRET).error).toBe('Malformed zonos-signature header');
  });
});
