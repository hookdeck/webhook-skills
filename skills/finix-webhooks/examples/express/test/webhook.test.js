const crypto = require('crypto');
const request = require('supertest');

// Finix signing keys are 64 hex characters, used as UTF-8 text (never hex-decoded). Synthetic value.
const KEY = '5e2b8c4f1a7d3e9b6c0f2a8d4e1b7c3f9a6d2e8b5c1f7a3d9e6b2c8f4a1d7e3b';
process.env.FINIX_WEBHOOK_SECRET = KEY;

const { app, verifyFinixSignature, parseFinixSignature } = require('../src/index');

// Based on the transfer event in Finix's "Integrating into Webhooks" FAQ
const transferUpdated = {
  id: 'event_cgGzzdKrV3fbsd74ugymaX',
  type: 'updated',
  entity: 'transfer',
  occurred_at: '2023-01-05T21:58:48.022174',
  _embedded: {
    transfers: [
      { id: 'TR3CpnVVxM1iapJgxdyb5Hsz', type: 'DEBIT', state: 'SUCCEEDED', amount: 662154, currency: 'USD' },
    ],
  },
};
const transferCreated = { ...transferUpdated, id: 'event_7eAz5GUWUGa9sGcToi1Xk4', type: 'created' };
const disputeCreated = {
  id: 'event_dispute1',
  type: 'created',
  entity: 'dispute',
  _embedded: { disputes: [{ id: 'DIs7yQRkHDdMYhurzYz72SFk', state: 'PENDING' }] },
};

const now = () => Math.floor(Date.now() / 1000);

// Finix signs "<timestamp>:<raw body>" and sends "timestamp=<ts>, sig=<hex>"
function hmacHex(body, timestamp, key = KEY) {
  return crypto.createHmac('sha256', key).update(`${timestamp}:${body}`).digest('hex');
}
function sign(body, timestamp = now(), key = KEY) {
  return `timestamp=${timestamp}, sig=${hmacHex(body, timestamp, key)}`;
}

function send(rawBody, { signature = sign(rawBody), contentType = 'application/json' } = {}) {
  let req = request(app).post('/webhooks/finix').set('Content-Type', contentType);
  if (signature !== null) req = req.set('Finix-Signature', signature);
  return req.send(rawBody);
}

describe('Finix webhook route', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('accepts a transfer.updated event with a valid signature', async () => {
    const res = await send(JSON.stringify(transferUpdated));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith('transfer.updated: transfer TR3CpnVVxM1iapJgxdyb5Hsz for 662154 USD is SUCCEEDED');
  });

  it('accepts transfer.created and dispute.created events', async () => {
    expect((await send(JSON.stringify(transferCreated))).status).toBe(200);
    expect((await send(JSON.stringify(disputeCreated))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('dispute.created: dispute DIs7yQRkHDdMYhurzYz72SFk is PENDING');
  });

  it('logs and accepts events it does not handle', async () => {
    const event = { id: 'event_x', entity: 'settlement', type: 'accruing_started', _embedded: {} };
    expect((await send(JSON.stringify(event))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled Finix event: settlement.accruing_started');
  });

  it('verifies the exact bytes received (Finix pretty-prints its JSON)', async () => {
    const raw = '{\n  "id" : "event_1",\n  "type" : "created",\n  "entity" : "application_profile",\n  "_embedded" : { }\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type', async () => {
    expect((await send(JSON.stringify(transferCreated), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('accepts the header with or without the space and with uppercase hex', async () => {
    const raw = JSON.stringify(transferCreated);
    const ts = now();
    const hex = hmacHex(raw, ts);
    expect((await send(raw, { signature: `timestamp=${ts},sig=${hex}` })).status).toBe(200);
    expect((await send(raw, { signature: `timestamp=${ts},  sig=${hex}` })).status).toBe(200);
    expect((await send(raw, { signature: `timestamp=${ts}, sig=${hex.toUpperCase()}` })).status).toBe(200);
  });

  it('accepts the event when any of several signatures matches', async () => {
    const raw = JSON.stringify(transferCreated);
    const ts = now();
    const other = hmacHex(raw, ts, 'previous-signing-key');
    const header = `timestamp=${ts}, sig=${other}, sig=${hmacHex(raw, ts)}`;
    expect((await send(raw, { signature: header })).status).toBe(200);
  });

  it('rejects a missing or empty signature on a non-empty body with 401', async () => {
    const raw = JSON.stringify(transferCreated);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { signature: '' })).status).toBe(401);
  });

  it('rejects a signature made with the wrong key or a hex-decoded key', async () => {
    const raw = JSON.stringify(transferCreated);
    const ts = now();
    const decoded = crypto.createHmac('sha256', Buffer.from(KEY, 'hex')).update(`${ts}:${raw}`).digest('hex');
    expect((await send(raw, { signature: sign(raw, ts, 'another-key') })).status).toBe(401);
    expect((await send(raw, { signature: `timestamp=${ts}, sig=${decoded}` })).status).toBe(401);
  });

  it('rejects a tampered body or timestamp', async () => {
    const raw = JSON.stringify(transferCreated);
    const ts = now();
    const hex = hmacHex(raw, ts);
    expect((await send(raw.replace('SUCCEEDED', 'FAILED'), { signature: sign(raw, ts) })).status).toBe(401);
    expect((await send(raw, { signature: `timestamp=${ts - 1}, sig=${hex}` })).status).toBe(401);
  });

  it('rejects a signature over "<timestamp>.<body>" or the body alone', async () => {
    const raw = JSON.stringify(transferCreated);
    const ts = now();
    const dot = crypto.createHmac('sha256', KEY).update(`${ts}.${raw}`).digest('hex');
    const bodyOnly = crypto.createHmac('sha256', KEY).update(raw).digest('hex');
    expect((await send(raw, { signature: `timestamp=${ts}, sig=${dot}` })).status).toBe(401);
    expect((await send(raw, { signature: `timestamp=${ts}, sig=${bodyOnly}` })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    const raw = JSON.stringify(transferCreated);
    const ts = now();
    const hex = hmacHex(raw, ts);
    const malformed = [
      hex, // bare hex
      `sig=${hex}`, // no timestamp
      `timestamp=${ts}`, // no sig
      `timestamp=${ts}; sig=${hex}`, // wrong separator
      `timestamp=t${ts}, sig=${hex}`, // non-digit timestamp
      `timestamp=${ts}, timestamp=${ts}, sig=${hex}`, // duplicate timestamp
      `timestamp=${ts}, sig=${hex}, v1=${hex}`, // unknown key
      `timestamp=${ts}, sig=${hex.slice(0, -1)}`, // short
      `timestamp=${ts}, sig=${hex}0`, // long
      `timestamp=${ts}, sig=sha256=${hex}`, // prefixed
      `timestamp=${ts}, sig=${Buffer.from(hex, 'hex').toString('base64')}`, // base64
      `timestamp=${ts}, sig=`, // empty sig
    ];
    for (const signature of malformed) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('applies no timestamp window by default', async () => {
    const raw = JSON.stringify(transferCreated);
    expect((await send(raw, { signature: sign(raw, now() - 86400) })).status).toBe(200);
    expect((await send(raw, { signature: sign(raw, 1700000000) })).status).toBe(200);
  });

  it('treats FINIX_WEBHOOK_TOLERANCE_SECONDS=0 as no window', async () => {
    process.env.FINIX_WEBHOOK_TOLERANCE_SECONDS = '0';
    try {
      const raw = JSON.stringify(transferCreated);
      expect((await send(raw, { signature: sign(raw, now() - 86400) })).status).toBe(200);
    } finally {
      delete process.env.FINIX_WEBHOOK_TOLERANCE_SECONDS;
    }
  });

  it('with FINIX_WEBHOOK_TOLERANCE_SECONDS=300, rejects stale or future timestamps', async () => {
    process.env.FINIX_WEBHOOK_TOLERANCE_SECONDS = '300';
    try {
      const raw = JSON.stringify(transferCreated);
      expect((await send(raw, { signature: sign(raw, now() - 301) })).status).toBe(401);
      expect((await send(raw, { signature: sign(raw, now() + 301) })).status).toBe(401);
      expect((await send(raw, { signature: sign(raw, now() - 240) })).status).toBe(200);
    } finally {
      delete process.env.FINIX_WEBHOOK_TOLERANCE_SECONDS;
    }
  });

  it('acknowledges the empty validation request Finix sends when a webhook is created', async () => {
    expect((await send('', { signature: null })).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Finix webhook validation request acknowledged');
    // An empty body with a signature is still verified
    expect((await send('', { signature: sign('') })).status).toBe(200);
    expect((await send('', { signature: sign('', now(), 'another-key') })).status).toBe(401);
  });

  it('returns 400 for invalid JSON with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
  });

  it('returns 400 when the body is not an event with entity and type', async () => {
    for (const raw of ['null', '[1,2]', '42', '{"type":"created"}', '{"entity":"transfer"}', '{"entity":1,"type":"x"}']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    const weird = { entity: 'transfer', type: 'created', _embedded: { transfers: ['x', 1] } };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
    expect((await send(JSON.stringify({ ...weird, _embedded: 'x' }))).status).toBe(200);
  });

  it('returns 500 when the signing key is not configured', async () => {
    delete process.env.FINIX_WEBHOOK_SECRET;
    try {
      expect((await send(JSON.stringify(transferCreated))).status).toBe(500);
    } finally {
      process.env.FINIX_WEBHOOK_SECRET = KEY;
    }
  });
});

describe('verifyFinixSignature', () => {
  // Inputs from Finix's documented example (key, timestamp and pretty-printed body). The
  // signature printed in the docs does not reproduce from these inputs, so this test signs them
  // with the documented algorithm instead.
  const DOCS_KEY = 'a1fc2b789d958e8a9a3517c9c8b129d5c2cecedfc68788345aaf9a5b2a859976';
  const DOCS_TIMESTAMP = 1764948460;
  const DOCS_BODY =
    '{\n  "id" : "event_7eAz5GUWUGa9sGcToi1Xk3",\n  "type" : "created",\n  "entity" : "application_profile"\n}';

  it('verifies "<timestamp>:<body>" with the documented key and timestamp', () => {
    const header = sign(DOCS_BODY, DOCS_TIMESTAMP, DOCS_KEY);
    const at = (nowSeconds, toleranceSeconds) =>
      verifyFinixSignature(Buffer.from(DOCS_BODY), header, DOCS_KEY, { nowSeconds, toleranceSeconds });
    expect(at(DOCS_TIMESTAMP, 300)).toEqual({ valid: true });
    expect(at(DOCS_TIMESTAMP + 300, 300).valid).toBe(true);
    expect(at(DOCS_TIMESTAMP + 301, 300).error).toBe('Timestamp outside the tolerance window');
    // No tolerance (the default): the timestamp is not checked once a signature matches
    expect(at(DOCS_TIMESTAMP + 301, 0)).toEqual({ valid: true });
    expect(verifyFinixSignature(Buffer.from(DOCS_BODY), header, DOCS_KEY)).toEqual({ valid: true });
  });

  it('parses the header strictly', () => {
    const hex = 'A'.repeat(64);
    expect(parseFinixSignature(`timestamp=1, sig=${hex}`)).toEqual({ timestamp: '1', sigs: ['a'.repeat(64)] });
    expect(parseFinixSignature(undefined)).toBeNull();
    expect(verifyFinixSignature(Buffer.from('{}'), ['a'], KEY).valid).toBe(false);
  });
});
