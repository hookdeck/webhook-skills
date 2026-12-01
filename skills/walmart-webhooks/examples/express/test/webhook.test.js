const request = require('supertest');

process.env.WALMART_WEBHOOK_USERNAME = 'test_user';
process.env.WALMART_WEBHOOK_PASSWORD = 'test_password';
delete process.env.WALMART_AUTH_HEADER;

const { app, verifyWalmartBasicAuth, describeEvent } = require('../src/index');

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

describe('verifyWalmartBasicAuth', () => {
  it('accepts the Basic form', () => {
    expect(verifyWalmartBasicAuth(`Basic ${encoded}`, 'test_user', 'test_password')).toBe(true);
  });

  it('accepts the bare Base64 form', () => {
    expect(verifyWalmartBasicAuth(encoded, 'test_user', 'test_password')).toBe(true);
  });

  it('rejects wrong credentials', () => {
    const wrong = Buffer.from('test_user:other').toString('base64');
    expect(verifyWalmartBasicAuth(`Basic ${wrong}`, 'test_user', 'test_password')).toBe(false);
  });

  it('rejects a missing header', () => {
    expect(verifyWalmartBasicAuth(undefined, 'test_user', 'test_password')).toBe(false);
  });

  it('returns null when credentials are not configured', () => {
    expect(verifyWalmartBasicAuth(`Basic ${encoded}`, '', '')).toBe(null);
  });
});

describe('describeEvent', () => {
  it('reads source.eventType and builds a dedupe key', () => {
    const e = describeEvent(offerUnpublished);
    expect(e.eventType).toBe('OFFER_UNPUBLISHED');
    expect(e.dedupeKey).toBe('03d34580-61d4-11ea-9e23-cd38810ff7cd:OFFER_UNPUBLISHED');
  });

  it('reads the ORDER_UPDATES sub-event from payload.meta or payload', () => {
    expect(describeEvent({ source: { eventType: 'ORDER_UPDATES' }, payload: { meta: { subEventType: 'FRAUD_CANCEL' } } }).subType)
      .toBe('FRAUD_CANCEL');
    expect(describeEvent({ source: { eventType: 'ORDER_UPDATES' }, payload: { subEventType: 'PO_CREATED' } }).subType)
      .toBe('PO_CREATED');
  });
});

describe('POST /webhooks/walmart', () => {
  it('returns 200 with valid credentials', async () => {
    const res = await request(app)
      .post('/webhooks/walmart')
      .set('Content-Type', 'application/json')
      .set('Authorization', `Basic ${encoded}`)
      .send(JSON.stringify(offerUnpublished));
    expect(res.status).toBe(200);
  });

  it('returns 401 without credentials', async () => {
    const res = await request(app)
      .post('/webhooks/walmart')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(offerUnpublished));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a body without source.eventType', async () => {
    const res = await request(app)
      .post('/webhooks/walmart')
      .set('Content-Type', 'application/json')
      .set('Authorization', `Basic ${encoded}`)
      .send(JSON.stringify({ eventType: 'OFFER_UNPUBLISHED' }));
    expect(res.status).toBe(400);
  });

  it('accepts unknown event types', async () => {
    const res = await request(app)
      .post('/webhooks/walmart')
      .set('Content-Type', 'application/json')
      .set('Authorization', `Basic ${encoded}`)
      .send(JSON.stringify({ source: { eventType: 'SOMETHING_NEW', eventId: 'x' }, payload: {} }));
    expect(res.status).toBe(200);
  });
});
