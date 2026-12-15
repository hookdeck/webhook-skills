import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/paycor/route';
import { verifyPaycorSignature } from '../lib/paycor';

// Synthetic Event Secret (AppCreator asks you to generate a random string) and the
// Event Notification URL set in AppCreator
const SECRET = 'test_event_secret_Q2hhbmdlTWUtUGF5Y29yLUV2ZW50cw';
const NOTIFICATION_URL = 'https://example.com/webhooks/paycor';
const DATE = 'Tue, 15 Dec 2026 10:00:00 GMT';

// Event body from Paycor's Event Triggers documentation
const employeeCreated = {
  EventType: 'Employee.Created',
  EventId: 'e8cc9552-0a79-4c44-8358-fcdd8cf9c741',
  TenantId: 851966,
  LegalEntityId: 770137,
  ItemId: '5441d21d-4ef7-4530-b77f-99ac0a281065',
  ExtendedProperties: {},
  ChangedFields: [],
  Resource: {
    Id: '5441d21d-4ef7-4530-b77f-99ac0a281065',
    Url: '/v2/employees/5441d21d-4ef7-4530-b77f-99ac0a281065',
  },
};

// Paycor signs URL + body + Date header, concatenated, as base64(HMAC-SHA256(secret, ...))
function sign(body: string, { url = NOTIFICATION_URL, date = DATE, secret = SECRET } = {}) {
  return crypto.createHmac('sha256', secret).update(`${url}${body}${date}`).digest('base64');
}

interface Options {
  signature?: string | null;
  date?: string | null;
  contentType?: string;
}

function send(body: string, { signature = sign(body), date = DATE, contentType = 'application/json' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (date !== null) headers['date'] = date;
  if (signature !== null) headers['paycor-signature'] = signature;
  // The request URL here is localhost: verification must use PAYCOR_NOTIFICATION_URL instead
  return POST(new NextRequest('http://localhost:3000/webhooks/paycor', { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.PAYCOR_EVENT_SECRET = SECRET;
  process.env.PAYCOR_NOTIFICATION_URL = NOTIFICATION_URL;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.PAYCOR_EVENT_SECRET = SECRET;
  process.env.PAYCOR_NOTIFICATION_URL = NOTIFICATION_URL;
});

describe('Paycor event notification route', () => {
  it('accepts an Employee.Created event with a valid signature', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(JSON.stringify(employeeCreated));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith(
      'Employee.Created: employee 5441d21d-4ef7-4530-b77f-99ac0a281065 in legal entity 770137'
    );
  });

  it('verifies the exact bytes received and accepts any content type', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send('{\n  "EventType": "Employee.Modified",   "x": "Zoë ☃"\n}')).status).toBe(200);
    expect((await send(JSON.stringify(employeeCreated), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects missing headers, a wrong secret and a tampered body with 401', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(employeeCreated);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { date: null })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, { secret: 'another-secret' }) })).status).toBe(401);
    expect((await send(raw.replace('770137', '770138'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects a signature for another Date value or URL', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(employeeCreated);
    expect((await send(raw, { date: 'Tue, 15 Dec 2026 10:00:01 GMT' })).status).toBe(401);
    for (const url of ['http://localhost:3000/webhooks/paycor', 'http://example.com/webhooks/paycor', `${NOTIFICATION_URL}/`]) {
      expect((await send(raw, { signature: sign(raw, { url }) })).status).toBe(401);
    }
  });

  it('rejects malformed signatures', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(employeeCreated);
    const good = sign(raw);
    const hex = crypto.createHmac('sha256', SECRET).update(`${NOTIFICATION_URL}${raw}${DATE}`).digest('hex');
    for (const signature of [hex, good.slice(0, -1), `${good}x`, `sha256=${good}`, '']) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON or a non-object body with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
    expect((await send('[1,2]')).status).toBe(400);
  });

  it('returns 500 when the secret or notification URL is not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.PAYCOR_EVENT_SECRET;
    expect((await send(JSON.stringify(employeeCreated))).status).toBe(500);
    process.env.PAYCOR_EVENT_SECRET = SECRET;
    delete process.env.PAYCOR_NOTIFICATION_URL;
    expect((await send(JSON.stringify(employeeCreated))).status).toBe(500);
  });
});

describe('verifyPaycorSignature', () => {
  it('returns { valid, error } without throwing on bad input', () => {
    const args = { rawBody: Buffer.from('{}'), date: DATE, notificationUrl: NOTIFICATION_URL, secret: SECRET };
    expect(verifyPaycorSignature({ ...args, signature: sign('{}') })).toEqual({ valid: true });
    expect(verifyPaycorSignature({ ...args, signature: null }).valid).toBe(false);
    expect(verifyPaycorSignature({ ...args, signature: sign('{}'), date: null }).valid).toBe(false);
  });
});
