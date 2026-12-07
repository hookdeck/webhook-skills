import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { POST } from '../app/webhooks/autodesk-flow/route';

// The Secret Token is free text typed into the webhook record in Flow Production Tracking
const webhookSecret = 'flow_test_secret_token';

beforeAll(() => {
  process.env.AUTODESK_FLOW_WEBHOOK_SECRET = webhookSecret;
});

let logSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

const logged = () => logSpy.mock.calls.map((args) => args.join(' ')).join('\n');

/**
 * Generate an X-SG-SIGNATURE value the same way Flow does:
 * "sha1=" + hex(HMAC-SHA1(secret token, raw body))
 */
function generateSignature(payload: string, secret = webhookSecret): string {
  return 'sha1=' + crypto.createHmac('sha1', secret).update(payload).digest('hex');
}

// Headers documented under "Acknowledgements > Example headers"
function buildRequest(body: string, signature?: string | null): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'x-sg-webhook-id': '30f279a0-42a6-4cf2-bb5e-6fc550d187c8',
    'x-sg-delivery-id': 'dea7a71d-4896-482f-b238-b61820df8b65',
    'x-sg-event-batch-id': '1',
    'x-sg-event-batch-size': '4',
    'x-sg-event-batch-index': '3',
    'x-sg-webhook-site-url': 'https://yoursite.shotgunstudio.com/',
  };
  const sig = signature === undefined ? generateSignature(body) : signature;
  if (sig !== null) headers['x-sg-signature'] = sig;
  return new Request('http://localhost:3000/webhooks/autodesk-flow', { method: 'POST', headers, body });
}

// Non-batched delivery, from the example in Autodesk's webhook docs
const delivery = (overrides: Record<string, unknown> = {}) => ({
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

const single = (overrides?: Record<string, unknown>) =>
  JSON.stringify({ data: delivery(overrides), timestamp: '2022-02-01T20:53:09Z' });

// Batched delivery, from the batched example in Autodesk's docs (no delivery_id per element)
const batchElement = (id: string, eventType = 'Shotgun_Asset_Change') => ({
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

const batched = (...elements: object[]) =>
  JSON.stringify({ timestamp: '2021-02-22T18:04:40.140Z', data: { deliveries: elements } });

describe('signature verification', () => {
  const body = single();
  const valid = generateSignature(body);

  it('accepts a valid sha1=<hex> signature', async () => {
    expect((await POST(buildRequest(body))).status).toBe(200);
  });

  it('accepts uppercase hex', async () => {
    expect((await POST(buildRequest(body, 'sha1=' + valid.slice(5).toUpperCase()))).status).toBe(200);
  });

  it('rejects a bare hex digest without the sha1= prefix', async () => {
    expect((await POST(buildRequest(body, valid.slice(5)))).status).toBe(401);
  });

  it('rejects an HMAC-SHA256 signature', async () => {
    const hex = crypto.createHmac('sha256', webhookSecret).update(body).digest('hex');
    expect((await POST(buildRequest(body, `sha1=${hex}`))).status).toBe(401);
    expect((await POST(buildRequest(body, `sha256=${hex}`))).status).toBe(401);
  });

  it('rejects a signature made with another token', async () => {
    expect((await POST(buildRequest(body, generateSignature(body, 'other')))).status).toBe(401);
  });

  it('rejects a re-serialised body', async () => {
    const reserialised = JSON.stringify(JSON.parse(body), null, 2);
    expect((await POST(buildRequest(reserialised, valid))).status).toBe(401);
  });

  it('rejects malformed values', async () => {
    for (const sig of ['sha1=abc', `${valid}00`, `${valid.slice(0, -2)}zz`, 'sha1=', '']) {
      expect((await POST(buildRequest(body, sig))).status).toBe(401);
    }
  });

  it('rejects a missing header (no Secret Token on the webhook)', async () => {
    expect((await POST(buildRequest(body, null))).status).toBe(401);
  });

  it('rejects when the secret is not configured', async () => {
    delete process.env.AUTODESK_FLOW_WEBHOOK_SECRET;
    try {
      expect((await POST(buildRequest(body))).status).toBe(401);
    } finally {
      process.env.AUTODESK_FLOW_WEBHOOK_SECRET = webhookSecret;
    }
  });
});

describe('event handling', () => {
  it.each(['Shotgun_Shot_Change', 'Shotgun_Version_New', 'Shotgun_Task_Change', 'Shotgun_Note_New'])(
    'accepts %s',
    async (eventType) => {
      const res = await POST(buildRequest(single({ event_type: eventType })));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: true });
    }
  );

  it('routes lifecycle events by suffix for any entity type', async () => {
    await POST(buildRequest(single({ event_type: 'Shotgun_CustomEntity06_New' })));
    await POST(buildRequest(single({ event_type: 'Shotgun_Playlist_Retirement' })));
    await POST(buildRequest(single({ event_type: 'Shotgun_Playlist_Revival' })));
    expect(logged()).toMatch(/CustomEntity06 1246 created/);
    expect(logged()).toMatch(/Playlist 1246 retired/);
    expect(logged()).toMatch(/Playlist 1246 revived/);
  });

  // The Test Connection button's payload, from Autodesk's docs (documented batched)
  it('skips processing for a Test Connection delivery', async () => {
    const testConnection = {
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
    };
    const body = JSON.stringify({
      data: { deliveries: [testConnection] },
      timestamp: '2024-03-11T16:22:46Z',
    });
    const res = await POST(buildRequest(body, generateSignature(body)));
    expect(res.status).toBe(200);
    const out = logged();
    expect(out).toMatch(/Test Connection from webhook 085512eb-0c62-4e98-bd36-386bb6579e2d; skipping processing/);
    // Not mistaken for a custom or lifecycle event, and not left unhandled
    expect(out).not.toMatch(/Custom event|Unhandled event|created|changed/);
  });

  it('treats custom events that look like lifecycle events as custom', async () => {
    await POST(buildRequest(single({ event_type: 'Shotgun_Reading_Change' })));
    expect(logged()).toMatch(/Custom event: Shotgun_Reading_Change/);
  });

  it('handles every delivery of a batched request, keyed by element id', async () => {
    const res = await POST(buildRequest(batched(batchElement('170.141.0'), batchElement('170.141.1', 'Shotgun_Asset_New'))));
    expect(res.status).toBe(200);
    expect(logged()).toMatch(/Shotgun_Asset_Change \(key 170\.141\.0/);
    expect(logged()).toMatch(/Shotgun_Asset_New \(key 170\.141\.1/);
  });

  it('falls back to the x-sg-delivery-id header for a non-batched delivery without delivery_id', async () => {
    await POST(buildRequest(single({ delivery_id: undefined })));
    expect(logged()).toMatch(/key dea7a71d-4896-482f-b238-b61820df8b65/);
  });

  it('waits for the non-transient thumbnail event', async () => {
    await POST(buildRequest(single({ attribute_name: 'image', meta: { attribute_name: 'image', is_transient: true } })));
    expect(logged()).toMatch(/thumbnail pending/);
  });

  it('tolerates an oversized payload with values stripped', async () => {
    const res = await POST(
      buildRequest(single({ meta: { type: 'attribute_change', attribute_name: 'description' }, warning: 'Payload too large' }))
    );
    expect(res.status).toBe(200);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringMatching(/re-fetch EventLogEntry 545175/));
    expect(logged()).toMatch(/new value not included/);
  });

  it('accepts unknown events and wrong-typed fields with 200', async () => {
    expect((await POST(buildRequest(single({ event_type: 'Something_New_Later' })))).status).toBe(200);
    expect((await POST(buildRequest(JSON.stringify({ data: { event_type: 5, entity: 'x', meta: [1] } })))).status).toBe(200);
  });

  it('rejects signed bodies that are not JSON or not the expected shape with 400', async () => {
    for (const body of ['not json', '[1]', '{"timestamp":"x"}', '{"data":{"deliveries":[1]}}']) {
      expect((await POST(buildRequest(body))).status).toBe(400);
    }
  });
});
