const crypto = require('crypto');
const request = require('supertest');

// Synthetic Event Secret (AppCreator asks you to generate a random string) and the
// Event Notification URL set in AppCreator
const SECRET = 'test_event_secret_Q2hhbmdlTWUtUGF5Y29yLUV2ZW50cw';
const NOTIFICATION_URL = 'https://example.com/webhooks/paycor';
process.env.PAYCOR_EVENT_SECRET = SECRET;
process.env.PAYCOR_NOTIFICATION_URL = NOTIFICATION_URL;

const { app, verifyPaycorSignature } = require('../src/index');

// Event bodies from Paycor's Event Triggers documentation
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
const payrunDistributed = {
  EventType: 'Payroll.Payrun.Distributed',
  EventId: 'cd93ac09-e08f-45b8-946c-bc00b7bbd7fb',
  LegalEntityId: 200021,
  ItemId: 'eb96aaf9-81a2-0000-0000-0000550d0300',
  ExtendedProperties: { ProcessType: 'Posted', RunType: 'R' },
  ChangedFields: [],
  Resource: { Id: '200021', Url: '/v1/legalentities/200021/paydata?plannerId=eb96aaf9-81a2-0000-0000-0000550d0300' },
};

const DATE = 'Tue, 15 Dec 2026 10:00:00 GMT';

// Paycor signs URL + body + Date header, concatenated, as base64(HMAC-SHA256(secret, ...))
function sign(body, { url = NOTIFICATION_URL, date = DATE, secret = SECRET } = {}) {
  return crypto.createHmac('sha256', secret).update(`${url}${body}${date}`).digest('base64');
}

function send(rawBody, { signature = sign(rawBody), date = DATE, contentType = 'application/json' } = {}) {
  let req = request(app).post('/webhooks/paycor').set('Content-Type', contentType);
  if (date !== null) req = req.set('Date', date);
  if (signature !== null) req = req.set('paycor-signature', signature);
  return req.send(rawBody);
}

describe('Paycor event notification verification', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env.PAYCOR_EVENT_SECRET = SECRET;
    process.env.PAYCOR_NOTIFICATION_URL = NOTIFICATION_URL;
  });

  it('accepts an Employee.Created event with a valid signature', async () => {
    const res = await send(JSON.stringify(employeeCreated));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith(
      'Employee.Created: employee 5441d21d-4ef7-4530-b77f-99ac0a281065 in legal entity 770137'
    );
  });

  it('accepts a Payroll.Payrun.Distributed event', async () => {
    expect((await send(JSON.stringify(payrunDistributed))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith(
      'Payroll.Payrun.Distributed: fetch /v1/legalentities/200021/paydata?plannerId=eb96aaf9-81a2-0000-0000-0000550d0300'
    );
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    const raw = '{\n  "EventType": "Employee.Modified",   "ExtendedProperties": {"name": "Zoë ☃"}\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type and logs other events', async () => {
    const raw = JSON.stringify({ EventType: 'Department.Created', Resource: { Url: '/v1/departments/1' } });
    expect((await send(raw, { contentType: 'text/plain' })).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled Paycor event: Department.Created (/v1/departments/1)');
  });

  it('rejects a missing signature or Date header with 401', async () => {
    const raw = JSON.stringify(employeeCreated);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { date: null })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    const raw = JSON.stringify(employeeCreated);
    expect((await send(raw, { signature: sign(raw, { secret: 'another-secret' }) })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const raw = JSON.stringify(employeeCreated);
    expect((await send(raw.replace('770137', '770138'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects a signature for another Date value or URL', async () => {
    const raw = JSON.stringify(employeeCreated);
    expect((await send(raw, { date: 'Tue, 15 Dec 2026 10:00:01 GMT' })).status).toBe(401);
    // A URL rebuilt from proxy headers (http vs https, another host, a trailing slash) does not match
    for (const url of ['http://example.com/webhooks/paycor', 'http://127.0.0.1:3000/webhooks/paycor', `${NOTIFICATION_URL}/`]) {
      expect((await send(raw, { signature: sign(raw, { url }) })).status).toBe(401);
    }
  });

  it('rejects a signature computed with separators between the parts', async () => {
    const raw = JSON.stringify(employeeCreated);
    const withNewlines = crypto.createHmac('sha256', SECRET).update(`${NOTIFICATION_URL}\n${raw}\n${DATE}`).digest('base64');
    expect((await send(raw, { signature: withNewlines })).status).toBe(401);
  });

  it('rejects malformed signatures', async () => {
    const raw = JSON.stringify(employeeCreated);
    const good = sign(raw);
    const hex = crypto.createHmac('sha256', SECRET).update(`${NOTIFICATION_URL}${raw}${DATE}`).digest('hex');
    const urlSafe = good.replace(/\+/g, '-').replace(/\//g, '_');
    const bad = [hex, good.slice(0, -1), `${good}x`, `sha256=${good}`, ''];
    if (urlSafe !== good) bad.push(urlSafe);
    for (const signature of bad) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON or a non-object body with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
    expect((await send('[1,2]')).status).toBe(400);
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    const weird = { EventType: 'Employee.Created', ItemId: { x: 1 }, LegalEntityId: [], Resource: 'x' };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
  });

  it('returns 500 when the secret or notification URL is not configured', async () => {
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
    expect(verifyPaycorSignature({ ...args, signature: ['a'] }).valid).toBe(false);
    expect(verifyPaycorSignature({ ...args, signature: sign('{}'), date: 'bad\ndate' }).valid).toBe(false);
  });
});
