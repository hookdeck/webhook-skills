const crypto = require('crypto');
const request = require('supertest');

// Synthetic signing secret (Trengo's own sample uses 'my-secret'); used as UTF-8 text
const SECRET = 'trengo-test-signing-secret';
process.env.TRENGO_SIGNING_SECRET = SECRET;

const { app, parseBody } = require('../src/index');

const FORM = 'application/x-www-form-urlencoded';

// Form bodies with the fields listed in Trengo's "Event payload" docs
const inbound = new URLSearchParams({
  message_id: '901',
  ticket_id: '4521',
  contact_id: '77',
  message: 'Hi, where is my order?',
  contact_name: 'Jane Doe',
  contact_email: 'jane@example.com',
  channel_id: '12',
}).toString();
const ticketClosed = new URLSearchParams({ ticket_id: '4521' }).toString();

const now = () => Math.floor(Date.now() / 1000);

// Trengo signs "<timestamp>.<raw body>" and sends "<timestamp>;<hex>"
function sign(body, timestamp = now(), secret = SECRET) {
  return `${timestamp};${crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

function send(rawBody, { type = 'INBOUND', signature = sign(rawBody), contentType = FORM } = {}) {
  const path = type ? `/webhooks/trengo?type=${type}` : '/webhooks/trengo';
  let req = request(app).post(path);
  if (contentType !== null) req = req.set('Content-Type', contentType);
  if (signature !== null) req = req.set('Trengo-Signature', signature);
  return req.send(rawBody);
}

describe('Trengo webhook route', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('accepts a form-encoded INBOUND webhook with a valid signature', async () => {
    const res = await send(inbound);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith('INBOUND message 901 on ticket 4521 (channel 12)');
  });

  it('accepts a TICKET_CLOSED webhook', async () => {
    expect((await send(ticketClosed, { type: 'TICKET_CLOSED' })).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('TICKET_CLOSED: ticket 4521');
  });

  it('accepts a form body with a charset parameter and nested referral fields', async () => {
    const raw = `${inbound}&referral%5Bsource_type%5D=ad&referral%5Bctwa_clid%5D=abc`;
    expect((await send(raw, { contentType: `${FORM}; charset=UTF-8` })).status).toBe(200);
    expect(parseBody(Buffer.from(raw), FORM)['referral[source_type]']).toBe('ad');
  });

  it('accepts a JSON body', async () => {
    const raw = JSON.stringify({ ticket_id: 4521, status: 'OPEN' });
    expect((await send(raw, { type: 'TICKET_REOPENED', contentType: 'application/json' })).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('TICKET_REOPENED: ticket 4521 is OPEN');
  });

  it('reads the type from the body for WHATSAPP_* webhooks', async () => {
    const raw = new URLSearchParams({ type: 'WHATSAPP_MESSAGE_READ', message_id: '5', ticket_id: '6' }).toString();
    expect((await send(raw, { type: null })).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('WHATSAPP_MESSAGE_READ: message 5 on ticket 6');
  });

  it('logs and accepts webhooks whose type is unknown', async () => {
    expect((await send(ticketClosed, { type: null })).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled Trengo webhook type: (unknown)');
    expect((await send(ticketClosed, { type: 'lower_case' })).status).toBe(200);
  });

  it('verifies the exact bytes received', async () => {
    const raw = 'message_id=1&ticket_id=2&message=caf%C3%A9+%E2%98%83&contact_name=Zo%C3%AB';
    expect((await send(raw)).status).toBe(200);
  });

  it('rejects a missing or empty signature with 401', async () => {
    expect((await send(inbound, { signature: null })).status).toBe(401);
    expect((await send(inbound, { signature: '' })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    expect((await send(inbound, { signature: sign(inbound, now(), 'another-secret') })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const tampered = inbound.replace('4521', '9999');
    expect((await send(tampered, { signature: sign(inbound) })).status).toBe(401);
  });

  it('rejects a signature whose timestamp was changed', async () => {
    const [ts, hex] = sign(inbound).split(';');
    expect((await send(inbound, { signature: `${Number(ts) + 1};${hex}` })).status).toBe(401);
  });

  it('rejects a signature over the body alone or "<timestamp>;<body>"', async () => {
    const ts = now();
    const bodyOnly = crypto.createHmac('sha256', SECRET).update(inbound).digest('hex');
    const semicolon = crypto.createHmac('sha256', SECRET).update(`${ts};${inbound}`).digest('hex');
    expect((await send(inbound, { signature: `${ts};${bodyOnly}` })).status).toBe(401);
    expect((await send(inbound, { signature: `${ts};${semicolon}` })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    const [ts, hex] = sign(inbound).split(';');
    const malformed = [
      hex, // no timestamp
      ts, // no signature
      `${ts}.${hex}`, // wrong separator
      `${ts},${hex}`, // wrong separator
      `t=${ts};${hex}`, // non-digit timestamp
      `${ts};${hex.toUpperCase()}`, // uppercase hex
      `${ts};${hex.slice(0, -1)}`, // short
      `${ts};${hex}0`, // long
      `${ts};${hex};${hex}`, // extra part
      `${ts};${Buffer.from(hex, 'hex').toString('base64')}`, // base64
    ];
    for (const signature of malformed) {
      expect((await send(inbound, { signature })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON with a valid signature', async () => {
    for (const raw of ['not json', '[1,2]', 'null']) {
      expect((await send(raw, { contentType: 'application/json' })).status).toBe(400);
    }
  });

  it('returns 400 for a content type it cannot parse', async () => {
    expect((await send(inbound, { contentType: 'text/plain' })).status).toBe(400);
  });

  it('returns 500 when the signing secret is not configured', async () => {
    delete process.env.TRENGO_SIGNING_SECRET;
    try {
      expect((await send(inbound)).status).toBe(500);
    } finally {
      process.env.TRENGO_SIGNING_SECRET = SECRET;
    }
  });
});
