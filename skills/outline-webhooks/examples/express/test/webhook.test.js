const request = require('supertest');
const crypto = require('crypto');

// Outline generates secrets as 'ol_whs_' + 32 random characters; the whole
// string (prefix included) is the HMAC key.
const SECRET = 'ol_whs_abcdefghijklmnopqrstuvwxyz012345';
process.env.OUTLINE_WEBHOOK_SECRET = SECRET;
delete process.env.OUTLINE_WEBHOOK_TOLERANCE_SECONDS;

const { app, verifyOutlineSignature } = require('../src/index');

// Shape of Outline's presentWebhook() envelope
const delivery = {
  id: '5f2b6a4e-0d55-4c43-9a0b-3c8f0f1f6a11',
  actorId: '0a9c8f3e-6c1d-4b2e-8f4a-1b2c3d4e5f60',
  webhookSubscriptionId: '7d3e2c1b-9a8f-4e5d-b6c7-0f1e2d3c4b5a',
  createdAt: '2026-12-15T12:00:00.000Z',
  event: 'documents.publish',
  payload: {
    id: 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e',
    model: {
      id: 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e',
      title: 'Onboarding guide',
      url: '/doc/onboarding-guide-AbC123xyZ9',
    },
  },
};

/**
 * Mirrors Outline's WebhookSubscription.signature() (server/models/WebhookSubscription.ts):
 * createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex') -> `t=${ts},s=${sig}`
 */
function outlineSignature(payload, ts = Date.now(), secret = SECRET) {
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex');
  return `t=${ts},s=${sig}`;
}

function send(body, { header, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/outline').set('Content-Type', contentType);
  const value = header === undefined ? outlineSignature(body) : header;
  if (value !== null) req.set('Outline-Signature', value);
  return req.send(body);
}

describe('verifyOutlineSignature', () => {
  const body = JSON.stringify(delivery);
  const raw = Buffer.from(body);
  const ts = 1765800000000;

  it('accepts a signature produced by Outline\'s algorithm', () => {
    expect(verifyOutlineSignature(raw, outlineSignature(body, ts), SECRET)).toEqual({ valid: true });
  });

  it('matches a fixed regression vector', () => {
    // Computed with Outline's algorithm for this payload, timestamp and secret
    // (not a vendor-published vector).
    const header = 't=1765800000000,s=fc5f0fcc5cdac8d89738df789b912a2ec6246f3c6f437b3f5b82bf24473e8ad6';
    expect(verifyOutlineSignature(raw, header, SECRET).valid).toBe(true);
  });

  it('accepts uppercase hex', () => {
    const header = outlineSignature(body, ts);
    const upper = header.replace(/s=([0-9a-f]+)$/, (_, s) => `s=${s.toUpperCase()}`);
    expect(verifyOutlineSignature(raw, upper, SECRET).valid).toBe(true);
  });

  it('rejects a tampered body', () => {
    const header = outlineSignature(body, ts);
    expect(verifyOutlineSignature(Buffer.from(body.replace('Onboarding', 'Offboarding')), header, SECRET))
      .toEqual({ valid: false, error: 'Invalid signature' });
  });

  it('rejects a signature made with another secret', () => {
    const header = outlineSignature(body, ts, 'ol_whs_another_secret_0000000000000');
    expect(verifyOutlineSignature(raw, header, SECRET).error).toBe('Invalid signature');
  });

  it('rejects a changed timestamp', () => {
    const header = outlineSignature(body, ts).replace(`t=${ts}`, `t=${ts + 1}`);
    expect(verifyOutlineSignature(raw, header, SECRET).error).toBe('Invalid signature');
  });

  it('does not strip the ol_whs_ prefix from the key', () => {
    const header = outlineSignature(body, ts, SECRET.slice('ol_whs_'.length));
    expect(verifyOutlineSignature(raw, header, SECRET).valid).toBe(false);
  });

  it('rejects a missing header or secret', () => {
    expect(verifyOutlineSignature(raw, undefined, SECRET).error).toBe('Missing Outline-Signature header');
    expect(verifyOutlineSignature(raw, '', SECRET).error).toBe('Missing Outline-Signature header');
    expect(verifyOutlineSignature(raw, outlineSignature(body, ts), undefined).error).toBe('Webhook secret not configured');
  });

  it('rejects malformed headers without throwing', () => {
    const header = outlineSignature(body, ts);
    const sig = header.split(',s=')[1];
    const malformed = [
      sig, // bare signature
      `s=${sig},t=${ts}`, // reordered
      `t=${ts}, s=${sig}`, // whitespace
      ` ${header}`,
      `t=${ts},s=${sig.slice(0, -1)}`, // short
      `t=${ts},s=${sig}00`, // long
      `t=${ts},s=${sig.slice(0, -1)}g`, // non-hex
      `t=abc,s=${sig}`,
      `t=,s=${sig}`,
      `t=${ts},v1=${sig}`,
      `${header},${header}`, // duplicated header joined by a proxy
    ];
    for (const value of malformed) {
      expect(verifyOutlineSignature(raw, value, SECRET)).toEqual({ valid: false, error: 'Malformed Outline-Signature header' });
    }
  });

  it('ignores the timestamp when no tolerance is set', () => {
    const old = outlineSignature(body, 1000);
    expect(verifyOutlineSignature(raw, old, SECRET).valid).toBe(true);
    expect(verifyOutlineSignature(raw, old, SECRET, 0).valid).toBe(true);
  });

  it('checks the millisecond timestamp when a tolerance is set', () => {
    const now = ts;
    expect(verifyOutlineSignature(raw, outlineSignature(body, now - 299000), SECRET, 300, now).valid).toBe(true);
    expect(verifyOutlineSignature(raw, outlineSignature(body, now - 301000), SECRET, 300, now))
      .toEqual({ valid: false, error: 'Timestamp outside tolerance' });
    expect(verifyOutlineSignature(raw, outlineSignature(body, now + 301000), SECRET, 300, now).valid).toBe(false);
  });
});

describe('POST /webhooks/outline', () => {
  const body = JSON.stringify(delivery);

  it('returns 200 for a valid webhook', async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies whose whitespace and non-ASCII bytes would not survive re-serialization', async () => {
    const raw = '{ "id": "d1",  "event": "documents.update", "payload": { "id": "x", "model": { "title": "Café ☕" } } }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await send(body, { header: outlineSignature(body, 1700000000000) });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await send(body.replace('Onboarding', 'Offboarding'), { header: outlineSignature(body) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for the wrong secret', async () => {
    const res = await send(body, { header: outlineSignature(body, Date.now(), 'ol_whs_wrong') });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed header', async () => {
    const res = await send(body, { header: 'not-a-signature' });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the header is missing (webhook saved without a secret)', async () => {
    const res = await send(body, { header: null });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it('returns 500 when the secret is not configured', async () => {
    delete process.env.OUTLINE_WEBHOOK_SECRET;
    try {
      const res = await send(body);
      expect(res.status).toBe(500);
    } finally {
      process.env.OUTLINE_WEBHOOK_SECRET = SECRET;
    }
  });

  it.each([
    'documents.create', 'documents.publish', 'documents.update', 'documents.delete',
    'collections.create', 'comments.create', 'users.create', 'something.new',
  ])('acknowledges %s', async (event) => {
    const res = await send(JSON.stringify({ ...delivery, event }));
    expect(res.status).toBe(200);
  });

  it('handles a null model', async () => {
    const res = await send(JSON.stringify({ ...delivery, event: 'documents.delete', payload: { id: 'gone', model: null } }));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.OUTLINE_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.OUTLINE_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await send(body);
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const res = await send(body, { header: outlineSignature(body, Date.now() - 3600 * 1000) });
      expect(res.status).toBe(401);
    });
  });
});

describe('GET /health', () => {
  it('returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
