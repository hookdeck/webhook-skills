import { describe, it, expect, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';
import { verifyWalmartBasicAuth, describeEvent, POST } from '../app/webhooks/walmart/route';

beforeAll(() => {
  process.env.WALMART_WEBHOOK_USERNAME = 'test_user';
  process.env.WALMART_WEBHOOK_PASSWORD = 'test_password';
  delete process.env.WALMART_AUTH_HEADER;
});

const encoded = Buffer.from('test_user:test_password').toString('base64');

// Walmart's OFFER_UNPUBLISHED example (offer-unpublished-event page).
const offerUnpublished = {
  source: {
    eventType: 'OFFER_UNPUBLISHED',
    eventTime: '2019-02-21T01:01:08.000Z',
    eventId: '03d34580-61d4-11ea-9e23-cd38810ff7cd',
  },
  payload: {
    partnerId: '12300014482',
    sku: '83852627',
    publishStatus: 'UNPUBLISHED',
    lifecycleStatus: 'ACTIVE',
    statusChangeReasons: { SHIPPING_INFO_MISSING: 'No shipping information was set up.' },
  },
};

function post(body: unknown, auth?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (auth) headers.authorization = auth;
  return new NextRequest('http://localhost/webhooks/walmart', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

describe('verifyWalmartBasicAuth', () => {
  it('accepts the Basic and bare Base64 forms', () => {
    expect(verifyWalmartBasicAuth(`Basic ${encoded}`, 'test_user', 'test_password')).toBe(true);
    expect(verifyWalmartBasicAuth(encoded, 'test_user', 'test_password')).toBe(true);
  });

  it('rejects wrong or missing credentials', () => {
    const wrong = Buffer.from('test_user:other').toString('base64');
    expect(verifyWalmartBasicAuth(`Basic ${wrong}`, 'test_user', 'test_password')).toBe(false);
    expect(verifyWalmartBasicAuth(null, 'test_user', 'test_password')).toBe(false);
  });

  it('returns null when not configured', () => {
    expect(verifyWalmartBasicAuth(encoded, '', '')).toBe(null);
  });
});

describe('describeEvent', () => {
  it('builds a key from eventId, eventType and sub-type', () => {
    expect(describeEvent(offerUnpublished).dedupeKey).toBe(
      '03d34580-61d4-11ea-9e23-cd38810ff7cd:OFFER_UNPUBLISHED'
    );
    expect(
      describeEvent({ source: { eventType: 'ORDER_UPDATES' }, payload: { meta: { subEventType: 'PO_CREATED' } } })
        .subType
    ).toBe('PO_CREATED');
  });
});

describe('POST', () => {
  it('returns 200 with valid credentials', async () => {
    const res = await POST(post(offerUnpublished, `Basic ${encoded}`));
    expect(res.status).toBe(200);
  });

  it('returns 401 without credentials', async () => {
    const res = await POST(post(offerUnpublished));
    expect(res.status).toBe(401);
  });

  it('returns 400 without source.eventType', async () => {
    const res = await POST(post({ eventType: 'OFFER_UNPUBLISHED' }, `Basic ${encoded}`));
    expect(res.status).toBe(400);
  });
});
