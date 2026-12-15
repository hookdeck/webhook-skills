const crypto = require('crypto');
const request = require('supertest');

// Synthetic secret for most tests; Dojo's worked example uses its own published secret below
const SECRET = 'test_dojo_secret_value_123';
process.env.DOJO_WEBHOOK_SECRET = SECRET;

const { app, verifyDojoSignature } = require('../src/index');

// Dojo's published worked example (docs.dojo.tech/development-resources/webhooks)
const VECTOR_SECRET = 'PDYkJQq6sESYHp_zJuTTBQ';
const VECTOR_BODY =
  '{"id":"evt_hnnHxIKR_Uy6bhZCusCltw","event":"payment_intent.created","accountId":"acc_test","createdAt":"2022-02-01T13:07:41.8667859Z","data":{"paymentIntentId":"pi_vpwd4ooAPEqyNAQe4z89WQ","paymentStatus":"Created","captureMode":"Auto"}}';
const VECTOR_SIGNATURE =
  'sha256=4B-49-F8-FE-25-A7-E6-7D-00-4F-A7-9C-F8-0B-63-00-C7-77-B4-F2-2D-E5-E1-22-84-FA-04-18-50-A1-76-FD';

const statusUpdated = {
  id: 'evt_status_1',
  event: 'payment_intent.status_updated',
  accountId: 'acc_test',
  createdAt: '2026-06-08T13:07:41.8667859Z',
  data: { paymentIntentId: 'pi_123', paymentStatus: 'Captured', captureMode: 'Auto' },
};
const terminalStatus = {
  id: 'evt_terminal_1',
  event: 'terminal_session.status_updated',
  accountId: 'acc_example',
  createdAt: '2026-06-08T13:07:41.8667859Z',
  data: { terminalSessionId: 'ts_456', state: 'Authorized', terminalId: 'tm_1', sessionType: 'Payment' },
};

// Dojo's format: "sha256=" + uppercase hex byte pairs joined by "-"
function sign(body, secret = SECRET) {
  const hex = crypto.createHmac('sha256', secret).update(body).digest('hex').toUpperCase();
  return `sha256=${hex.match(/../g).join('-')}`;
}

function send(rawBody, { signature = sign(rawBody), contentType = 'application/json' } = {}) {
  let req = request(app).post('/webhooks/dojo').set('Content-Type', contentType);
  if (signature !== null) req = req.set('Dojo-Signature', signature);
  return req.send(rawBody);
}

describe('Dojo webhook verification', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env.DOJO_WEBHOOK_SECRET = SECRET;
  });

  it("matches Dojo's published worked example", async () => {
    expect(sign(VECTOR_BODY, VECTOR_SECRET)).toBe(VECTOR_SIGNATURE);
    expect(verifyDojoSignature(Buffer.from(VECTOR_BODY), VECTOR_SIGNATURE, VECTOR_SECRET)).toBe(true);
    process.env.DOJO_WEBHOOK_SECRET = VECTOR_SECRET;
    const res = await send(VECTOR_BODY, { signature: VECTOR_SIGNATURE });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith(
      'payment_intent.created: payment intent pi_vpwd4ooAPEqyNAQe4z89WQ is Created'
    );
  });

  it('rejects the worked example when the body is pretty-printed', async () => {
    process.env.DOJO_WEBHOOK_SECRET = VECTOR_SECRET;
    const pretty = JSON.stringify(JSON.parse(VECTOR_BODY), null, 2);
    expect((await send(pretty, { signature: VECTOR_SIGNATURE })).status).toBe(401);
  });

  it('accepts a payment_intent.status_updated event', async () => {
    const res = await send(JSON.stringify(statusUpdated));
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('payment_intent.status_updated: payment intent pi_123 is Captured');
  });

  it('accepts terminal session events', async () => {
    const res = await send(JSON.stringify(terminalStatus));
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('terminal_session.status_updated: terminal session ts_456 state Authorized');
  });

  it('handles payment_intent.send-receipt (hyphenated name)', async () => {
    const body = { ...statusUpdated, event: 'payment_intent.send-receipt' };
    expect((await send(JSON.stringify(body))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('payment_intent.send-receipt: send a receipt for pi_123');
  });

  it('logs and accepts events it does not handle', async () => {
    const res = await send(JSON.stringify({ id: 'evt_x', event: 'something.new', data: {} }));
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled Dojo event: something.new');
  });

  it('verifies the exact bytes received, for any content type', async () => {
    const raw = '{\n  "id": "evt_1",  "event": "payment_intent.created", "note": "café ☃"\n}';
    expect((await send(raw)).status).toBe(200);
    expect((await send(raw, { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects a missing or empty signature with 401', async () => {
    const raw = JSON.stringify(statusUpdated);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { signature: '' })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    const raw = JSON.stringify(statusUpdated);
    expect((await send(raw, { signature: sign(raw, 'another-secret') })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const raw = JSON.stringify(statusUpdated);
    expect((await send(raw.replace('Captured', 'Refunded'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects malformed signature values', async () => {
    const raw = JSON.stringify(statusUpdated);
    const good = sign(raw);
    const hex = crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
    const malformed = [
      good.slice('sha256='.length), // no prefix
      good.toLowerCase(), // lowercase hex (Dojo sends uppercase)
      `sha256=${hex.toUpperCase()}`, // no dashes
      `sha256=${hex}`, // plain hex
      `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('base64')}`, // base64
      `${good}-00`, // too long
      good.slice(0, -3), // too short
      `sha1=${good.slice(7)}`, // wrong algorithm label
    ];
    for (const signature of malformed) {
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
    const weird = JSON.stringify({ id: 5, event: 'payment_intent.created', data: ['x'] });
    expect((await send(weird)).status).toBe(200);
  });

  it('returns 500 when the secret is not configured', async () => {
    delete process.env.DOJO_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(statusUpdated))).status).toBe(500);
  });
});

describe('verifyDojoSignature', () => {
  it('rejects non-string headers', () => {
    const body = Buffer.from(VECTOR_BODY);
    expect(verifyDojoSignature(body, undefined, VECTOR_SECRET)).toBe(false);
    expect(verifyDojoSignature(body, [VECTOR_SIGNATURE], VECTOR_SECRET)).toBe(false);
    // HTTP trims header whitespace, so check surrounding whitespace directly
    expect(verifyDojoSignature(body, `${VECTOR_SIGNATURE} `, VECTOR_SECRET)).toBe(false);
    expect(verifyDojoSignature(body, `${VECTOR_SIGNATURE}\n`, VECTOR_SECRET)).toBe(false);
  });
});
