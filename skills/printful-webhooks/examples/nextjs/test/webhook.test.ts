import { describe, it, expect, afterEach } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// Printful's secret_key is a hex string; the HMAC key is its decoded bytes.
// This one is '0123456789abcdef' x 8 = 128 hex characters (64 bytes).
const SECRET = '0123456789abcdef'.repeat(8);
process.env.PRINTFUL_WEBHOOK_SECRET = SECRET;

import { POST } from '../app/webhooks/printful/route';
import { verifyPrintfulSignature, isHexSecret } from '../lib/printful';

// Known-answer vector: openssl dgst -sha256 -mac HMAC -macopt hexkey:$SECRET
const VECTOR_BODY = '{"type":"order_created","occurred_at":"2023-04-04T12:36:42Z","retries":0,"store_id":123456,"data":{"order":{"id":11111,"external_id":null,"status":"pending","store_id":123456,"dashboard_url":"https://www.printful.com/dashboard?order_id=11111","created_at":"2023-04-04T12:36:41Z","updated_at":"2023-04-04T12:36:42Z"}}}';
const VECTOR_SIGNATURE = '7a828f2ccb599dba79145f849037bf65b0c3061e4356e30beca8048093669355';
// What you get by (wrongly) keying with the hex text itself
const HEX_TEXT_KEY_SIGNATURE = 'e9900a3fd68cf4d9b3f5c03781f5832fed604ef291806d21aadb43f90be0a708';

/** hex(HMAC-SHA256(hex-decoded secret, raw body)) */
function sign(body: string, secretHex: string = SECRET): string {
  return crypto
    .createHmac('sha256', Buffer.from(secretHex, 'hex'))
    .update(Buffer.from(body))
    .digest('hex');
}

function makeRequest(body: string, opts: { signature?: string | null } = {}): NextRequest {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-pf-webhook-public-key': 'c29tZVB1YmxpY0tleQ==',
  };
  const signature = opts.signature === undefined ? sign(body) : opts.signature;
  if (signature !== null) headers['x-pf-webhook-signature'] = signature;
  return new NextRequest('http://localhost:3000/webhooks/printful', {
    method: 'POST',
    headers,
    body,
  });
}

describe('verifyPrintfulSignature', () => {
  const raw = Buffer.from(VECTOR_BODY);

  it('matches the known-answer vector (hex-decoded key)', () => {
    expect(sign(VECTOR_BODY)).toBe(VECTOR_SIGNATURE);
    expect(verifyPrintfulSignature(raw, VECTOR_SIGNATURE, SECRET)).toBe(true);
    expect(verifyPrintfulSignature(raw, VECTOR_SIGNATURE.toUpperCase(), SECRET)).toBe(true);
  });

  it('rejects a signature keyed with the hex text instead of the decoded bytes', () => {
    expect(verifyPrintfulSignature(raw, HEX_TEXT_KEY_SIGNATURE, SECRET)).toBe(false);
  });

  it('rejects another secret or a tampered body', () => {
    expect(verifyPrintfulSignature(raw, sign(VECTOR_BODY, 'ab'.repeat(64)), SECRET)).toBe(false);
    expect(verifyPrintfulSignature(Buffer.from(VECTOR_BODY + ' '), VECTOR_SIGNATURE, SECRET)).toBe(false);
  });

  it('rejects missing values', () => {
    expect(verifyPrintfulSignature(raw, null, SECRET)).toBe(false);
    expect(verifyPrintfulSignature(raw, '', SECRET)).toBe(false);
    expect(verifyPrintfulSignature(raw, VECTOR_SIGNATURE, undefined)).toBe(false);
    expect(verifyPrintfulSignature(raw, VECTOR_SIGNATURE, '')).toBe(false);
  });

  it('rejects malformed signatures and secrets without throwing', () => {
    expect(verifyPrintfulSignature(raw, VECTOR_SIGNATURE.slice(0, -1), SECRET)).toBe(false);
    expect(verifyPrintfulSignature(raw, VECTOR_SIGNATURE + '0', SECRET)).toBe(false);
    expect(verifyPrintfulSignature(raw, VECTOR_SIGNATURE.slice(0, 63) + 'g', SECRET)).toBe(false);
    expect(verifyPrintfulSignature(raw, 'sha256=' + VECTOR_SIGNATURE, SECRET)).toBe(false);
    expect(verifyPrintfulSignature(raw, Buffer.from(VECTOR_SIGNATURE, 'hex').toString('base64'), SECRET)).toBe(false);
    expect(verifyPrintfulSignature(raw, VECTOR_SIGNATURE, SECRET.slice(0, -1))).toBe(false);
    expect(verifyPrintfulSignature(raw, VECTOR_SIGNATURE, SECRET.slice(0, 64) + 'zz')).toBe(false);
  });

  it('isHexSecret accepts even-length hex only', () => {
    expect(isHexSecret(SECRET)).toBe(true);
    expect(isHexSecret('abc')).toBe(false);
    expect(isHexSecret('xyz0')).toBe(false);
    expect(isHexSecret(undefined)).toBe(false);
  });
});

describe('POST /webhooks/printful', () => {
  afterEach(() => { process.env.PRINTFUL_WEBHOOK_SECRET = SECRET; });

  it('returns 200 for the known-answer vector', async () => {
    const res = await POST(makeRequest(VECTOR_BODY, { signature: VECTOR_SIGNATURE }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "type": "order_updated",  "store_id": 1, "retries": 2, "data": { "order": { "id": 1, "external_id": "héllo" } } }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await POST(makeRequest(VECTOR_BODY.replace('11111', '22222'), { signature: VECTOR_SIGNATURE }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const res = await POST(makeRequest(VECTOR_BODY, { signature: sign(VECTOR_BODY, 'ab'.repeat(64)) }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature keyed with the hex text', async () => {
    const res = await POST(makeRequest(VECTOR_BODY, { signature: HEX_TEXT_KEY_SIGNATURE }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await POST(makeRequest(VECTOR_BODY, { signature: 'not-hex' }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature header is missing', async () => {
    const res = await POST(makeRequest(VECTOR_BODY, { signature: null }));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
  });

  it.each([
    'order_created', 'order_updated', 'order_failed', 'order_canceled',
    'shipment_sent', 'shipment_delivered', 'something_new',
  ])('acknowledges %s', async (type) => {
    const body = JSON.stringify({
      type, occurred_at: '2023-04-05T06:07:08Z', retries: 0, store_id: 12,
      data: { reason: 'test', order: { id: 1, status: 'pending' }, shipment: { id: 2, tracking_number: 'X' } },
    });
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
  });

  it('acknowledges catalog_stock_updated (array data)', async () => {
    const body = JSON.stringify({
      type: 'catalog_stock_updated', occurred_at: '2023-04-05T06:07:08Z', retries: 0, store_id: 12,
      data: [{ catalog_product_id: 71, catalog_variant_id: 4011, techniques: ['dtg'], availability: 'out of stock' }],
    });
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
  });

  it('returns 500 when PRINTFUL_WEBHOOK_SECRET is unset', async () => {
    delete process.env.PRINTFUL_WEBHOOK_SECRET;
    const res = await POST(makeRequest(VECTOR_BODY, { signature: VECTOR_SIGNATURE }));
    expect(res.status).toBe(500);
  });

  it('returns 500 when PRINTFUL_WEBHOOK_SECRET is not hex', async () => {
    process.env.PRINTFUL_WEBHOOK_SECRET = 'not-a-hex-secret';
    const res = await POST(makeRequest(VECTOR_BODY, { signature: VECTOR_SIGNATURE }));
    expect(res.status).toBe(500);
  });
});
