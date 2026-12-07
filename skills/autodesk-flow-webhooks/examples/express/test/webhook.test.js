const request = require('supertest');
const crypto = require('crypto');

// The Secret Token is free text typed into the webhook record in Flow Production Tracking
process.env.AUTODESK_FLOW_WEBHOOK_SECRET = 'flow_test_secret_token';

const {
  app,
  verifyAutodeskFlowSignature,
  normaliseDeliveries,
  deliveryKey,
  handleDelivery,
  CUSTOM_EVENTS,
} = require('../src/index');

const secret = process.env.AUTODESK_FLOW_WEBHOOK_SECRET;

/**
 * Generate an X-SG-SIGNATURE value the same way Flow does:
 * "sha1=" + hex(HMAC-SHA1(secret token, raw body))
 */
function generateSignature(payload, key = secret) {
  return 'sha1=' + crypto.createHmac('sha1', key).update(payload).digest('hex');
}

// Non-batched delivery, from the example in Autodesk's webhook docs
const delivery = (overrides = {}) => ({
  id: '11777.3065.0',
  meta: {
    type: 'attribute_change',
    entity_id: 1246,
    new_value: '*Add fog and mist with depth',
    old_value: '*Add fog and mist.',
    entity_type: 'Shot',
    attribute_name: 'description',
    field_data_type: 'text',
  },
  user: { id: 88, type: 'HumanUser' },
  entity: { id: 1246, type: 'Shot' },
  project: { id: 122, type: 'Project' },
  operation: 'update',
  created_at: '2022-02-01 20:53:08.523887',
  event_type: 'Shotgun_Shot_Change',
  delivery_id: '3a5de4ee-8f05-4eac-b537-611e845352fc',
  session_uuid: 'dd6a1d6a-83a0-11ec-8826-0242ac110006',
  attribute_name: 'description',
  event_log_entry_id: 545175,
  ...overrides,
});

const single = (overrides) => JSON.stringify({ data: delivery(overrides), timestamp: '2022-02-01T20:53:09Z' });

// Batched delivery, from the batched example in Autodesk's docs (no delivery_id per element)
const batchElement = (id, eventType = 'Shotgun_Asset_Change') => ({
  id,
  event_log_entry_id: 480850,
  event_type: eventType,
  operation: 'update',
  user: { type: 'HumanUser', id: 24 },
  entity: { type: 'Asset', id: 1424 },
  project: { type: 'Project', id: 132 },
  meta: {
    type: 'attribute_change',
    attribute_name: 'code',
    entity_type: 'Asset',
    entity_id: 1424,
    field_data_type: 'text',
    old_value: 'Cypress test asset for Webhooks deliveries',
    new_value: 'Revised test asset for Webhooks deliveries',
  },
  created_at: '2021-02-22 18:04:39.198641',
  attribute_name: 'code',
  session_uuid: null,
});

const batched = (...elements) =>
  JSON.stringify({ timestamp: '2021-02-22T18:04:40.140Z', data: { deliveries: elements } });

// Headers documented under "Acknowledgements > Example headers"
function postSigned(body, signature = generateSignature(body), contentType = 'application/json; charset=utf-8') {
  return request(app)
    .post('/webhooks/autodesk-flow')
    .set('Content-Type', contentType)
    .set('x-sg-webhook-id', '30f279a0-42a6-4cf2-bb5e-6fc550d187c8')
    .set('x-sg-delivery-id', 'dea7a71d-4896-482f-b238-b61820df8b65')
    .set('x-sg-event-batch-id', '1')
    .set('x-sg-event-batch-size', '4')
    .set('x-sg-event-batch-index', '3')
    .set('x-sg-webhook-site-url', 'https://yoursite.shotgunstudio.com/')
    .set('x-sg-signature', signature)
    .send(body);
}

let logSpy;
beforeEach(() => {
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const flushAsync = () => new Promise((resolve) => setImmediate(resolve));
const logged = () => logSpy.mock.calls.map((args) => args.join(' ')).join('\n');

describe('verifyAutodeskFlowSignature', () => {
  const body = Buffer.from(single());
  const valid = generateSignature(body);

  it('accepts a valid sha1=<hex> signature', () => {
    expect(verifyAutodeskFlowSignature(body, valid, secret)).toBe(true);
  });

  it('accepts uppercase hex', () => {
    expect(verifyAutodeskFlowSignature(body, 'sha1=' + valid.slice(5).toUpperCase(), secret)).toBe(true);
  });

  it('rejects a bare hex digest without the sha1= prefix', () => {
    expect(verifyAutodeskFlowSignature(body, valid.slice(5), secret)).toBe(false);
  });

  it('rejects an HMAC-SHA256 signature', () => {
    const sig = 'sha1=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
    expect(verifyAutodeskFlowSignature(body, sig, secret)).toBe(false);
    const sig256 = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
    expect(verifyAutodeskFlowSignature(body, sig256, secret)).toBe(false);
  });

  it('rejects a signature made with another token', () => {
    expect(verifyAutodeskFlowSignature(body, generateSignature(body, 'other'), secret)).toBe(false);
  });

  it('rejects a re-serialised body (key order / whitespace changed)', () => {
    const reserialised = Buffer.from(JSON.stringify(JSON.parse(body.toString()), null, 2));
    expect(verifyAutodeskFlowSignature(reserialised, valid, secret)).toBe(false);
  });

  it('rejects malformed values', () => {
    for (const sig of ['sha1=abc', `${valid}00`, `${valid.slice(0, -2)}zz`, 'sha1=', 'SHA1']) {
      expect(verifyAutodeskFlowSignature(body, sig, secret)).toBe(false);
    }
  });

  it('fails closed on a missing header or secret', () => {
    expect(verifyAutodeskFlowSignature(body, undefined, secret)).toBe(false);
    expect(verifyAutodeskFlowSignature(body, '', secret)).toBe(false);
    expect(verifyAutodeskFlowSignature(body, valid, undefined)).toBe(false);
    expect(verifyAutodeskFlowSignature(body, valid, '')).toBe(false);
  });
});

describe('normaliseDeliveries / deliveryKey', () => {
  it('wraps a non-batched delivery', () => {
    const result = normaliseDeliveries(JSON.parse(single()));
    expect(result.batched).toBe(false);
    expect(result.deliveries).toHaveLength(1);
  });

  it('unwraps a batched delivery, even with one element', () => {
    const result = normaliseDeliveries(JSON.parse(batched(batchElement('170.141.0'))));
    expect(result.batched).toBe(true);
    expect(result.deliveries).toHaveLength(1);
  });

  it('rejects shapes it cannot handle', () => {
    expect(normaliseDeliveries(null)).toBeNull();
    expect(normaliseDeliveries({ data: 'x' })).toBeNull();
    expect(normaliseDeliveries({ data: { deliveries: [1] } })).toBeNull();
  });

  it('prefers delivery_id, then the header (non-batched), then the dotted id', () => {
    expect(deliveryKey(delivery(), false, 'hdr')).toBe('3a5de4ee-8f05-4eac-b537-611e845352fc');
    expect(deliveryKey(delivery({ delivery_id: undefined }), false, 'hdr')).toBe('hdr');
    expect(deliveryKey(batchElement('170.141.1'), true, 'hdr')).toBe('170.141.1');
  });
});

describe('handleDelivery', () => {
  it('routes lifecycle events by suffix for any entity type', () => {
    handleDelivery(delivery({ event_type: 'Shotgun_CustomEntity06_New' }), 'k');
    handleDelivery(delivery({ event_type: 'Shotgun_Playlist_Retirement' }), 'k');
    handleDelivery(delivery({ event_type: 'Shotgun_Playlist_Revival' }), 'k');
    expect(logged()).toMatch(/CustomEntity06 1246 created/);
    expect(logged()).toMatch(/Playlist 1246 retired/);
    expect(logged()).toMatch(/Playlist 1246 revived/);
  });

  it('treats custom events that look like lifecycle events as custom', () => {
    handleDelivery(delivery({ event_type: 'Shotgun_Preferences_Change' }), 'k');
    expect(logged()).toMatch(/Custom event: Shotgun_Preferences_Change/);
  });

  // The Test Connection button's payload, from Autodesk's docs
  const testConnection = () => ({
    id: '947.476.0',
    event_log_entry_id: 335223354,
    event_type: 'Test_Connection',
    operation: 'test_connection',
    user: { type: 'HumanUser', id: 88 },
    entity: { type: null, id: 0 },
    project: { type: 'Project', id: 0 },
    meta: {
      type: 'test_connection',
      entity_type: 'null',
      entity_id: 'null',
      hook_id: '085512eb-0c62-4e98-bd36-386bb6579e2d',
    },
    created_at: '2024-03-11 16:22:46.098513',
    attribute_name: null,
    session_uuid: null,
    delivery_id: '6d0a3bcd-22d9-4321-940f-43bb92fdf6cf',
  });

  it('skips processing for a Test Connection delivery', () => {
    handleDelivery(testConnection(), 'k');
    const out = logged();
    expect(out).toMatch(/Test Connection from webhook 085512eb-0c62-4e98-bd36-386bb6579e2d; skipping processing/);
    // Not mistaken for a custom or lifecycle event, and not left unhandled
    expect(out).not.toMatch(/Custom event|Unhandled event|created|changed/);
  });

  it('accepts the Test Connection payload in its documented batched shape', async () => {
    const body = JSON.stringify({
      data: { deliveries: [testConnection()] },
      timestamp: '2024-03-11T16:22:46Z',
    });
    const res = await postSigned(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(normaliseDeliveries(JSON.parse(body))).toMatchObject({ batched: true });
  });

  it('waits for the non-transient thumbnail event', () => {
    handleDelivery(delivery({ attribute_name: 'image', meta: { attribute_name: 'image', is_transient: true } }), 'k');
    expect(logged()).toMatch(/thumbnail pending/);
  });

  it('tolerates an oversized payload with values stripped', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    handleDelivery(
      delivery({ meta: { type: 'attribute_change', attribute_name: 'description' }, warning: 'Payload too large' }),
      'k'
    );
    expect(warnSpy).toHaveBeenCalledWith(expect.stringMatching(/re-fetch EventLogEntry 545175/));
    expect(logged()).toMatch(/new value not included/);
  });
});

describe('POST /webhooks/autodesk-flow', () => {
  it.each(['Shotgun_Shot_Change', 'Shotgun_Version_New', 'Shotgun_Task_Change', 'Shotgun_Note_New'])(
    'accepts %s',
    async (eventType) => {
      const res = await postSigned(single({ event_type: eventType }));
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ received: true });
    }
  );

  it.each([...CUSTOM_EVENTS])('accepts custom event %s', async (eventType) => {
    const res = await postSigned(single({ event_type: eventType, meta: {} }));
    expect(res.status).toBe(200);
  });

  it('processes each delivery of a batched request after acknowledging', async () => {
    const res = await postSigned(batched(batchElement('170.141.0'), batchElement('170.141.1', 'Shotgun_Asset_New')));
    expect(res.status).toBe(200);
    await flushAsync();
    expect(logged()).toMatch(/Shotgun_Asset_Change \(key 170\.141\.0/);
    expect(logged()).toMatch(/Shotgun_Asset_New \(key 170\.141\.1/);
  });

  it('accepts unknown event types with 200', async () => {
    expect((await postSigned(single({ event_type: 'Something_New_Later' }))).status).toBe(200);
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    const body = JSON.stringify({ data: { event_type: 5, entity: 'x', meta: [1] } });
    expect((await postSigned(body)).status).toBe(200);
  });

  it('rejects a missing signature header with 401 (no Secret Token on the webhook)', async () => {
    const res = await request(app)
      .post('/webhooks/autodesk-flow')
      .set('Content-Type', 'application/json; charset=utf-8')
      .send(single());
    expect(res.status).toBe(401);
  });

  it('rejects with 401 when the secret is not configured', async () => {
    const body = single();
    delete process.env.AUTODESK_FLOW_WEBHOOK_SECRET;
    try {
      expect((await postSigned(body)).status).toBe(401);
    } finally {
      process.env.AUTODESK_FLOW_WEBHOOK_SECRET = secret;
    }
  });

  it('rejects an invalid signature with 401', async () => {
    expect((await postSigned(single(), 'sha1=' + '0'.repeat(40))).status).toBe(401);
  });

  it('rejects a body altered after signing', async () => {
    const body = single();
    const res = await postSigned(body.replace('1246', '1247'), generateSignature(body));
    expect(res.status).toBe(401);
  });

  it('rejects signed bodies that are not JSON or not the expected shape with 400', async () => {
    expect((await postSigned('not json')).status).toBe(400);
    expect((await postSigned('[1]')).status).toBe(400);
    expect((await postSigned('{"timestamp":"x"}')).status).toBe(400);
  });
});

describe('GET /health', () => {
  it('returns ok', async () => {
    expect((await request(app).get('/health')).status).toBe(200);
  });
});
