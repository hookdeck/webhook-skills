const request = require('supertest');
const crypto = require('crypto');

// Set test environment variables before importing app.
// Patreon webhook secrets are opaque strings, used as UTF-8 bytes.
process.env.PATREON_WEBHOOK_SECRET = 'test_webhook_secret';

const { app, verifyPatreonSignature } = require('../src/index');

const secret = process.env.PATREON_WEBHOOK_SECRET;

// Shaped like the members:* example payload in Patreon's docs
const memberPayload = {
  data: {
    attributes: {
      currently_entitled_amount_cents: 500,
      full_name: 'Platform',
      last_charge_date: '2026-12-01T10:00:00.000+00:00',
      last_charge_status: 'Paid',
      patron_status: 'active_patron',
    },
    id: 'd485d5ac-6c82-42c6-9c08-c50cf01b73d7',
    relationships: {
      campaign: { data: { id: '123456', type: 'campaign' } },
      user: { data: { id: '987654321', type: 'user' } },
    },
    type: 'member',
  },
  included: [],
};

/** hex(HMAC-MD5(secret, rawBody)) */
function sign(body, key = secret) {
  return crypto.createHmac('md5', key).update(Buffer.from(body)).digest('hex');
}

function send(body, { event = 'members:pledge:create', signature, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/patreon').set('Content-Type', contentType);
  const sig = signature === undefined ? sign(body) : signature;
  if (sig !== null) req.set('X-Patreon-Signature', sig);
  if (event !== null) req.set('X-Patreon-Event', event);
  return req.send(body);
}

describe('verifyPatreonSignature', () => {
  const body = Buffer.from(JSON.stringify(memberPayload));

  it('matches a fixed known-answer vector (HMAC-MD5, computed independently with openssl)', () => {
    // printf '%s' "$BODY" | openssl dgst -md5 -hmac hereisaverycomplexsecret
    const vectorBody = Buffer.from('{"data":{"id":"d485d5ac-6c82-42c6-9c08-c50cf01b73d7","type":"member"}}');
    const vectorSig = '35035a444b69c1b1a1cfff4b392a740a';
    expect(verifyPatreonSignature(vectorBody, vectorSig, 'hereisaverycomplexsecret')).toBe(true);
    expect(verifyPatreonSignature(vectorBody, vectorSig, 'wrong')).toBe(false);
  });

  it('accepts a valid signature', () => {
    expect(verifyPatreonSignature(body, sign(body), secret)).toBe(true);
  });

  it('accepts uppercase hex (same digest bytes)', () => {
    expect(verifyPatreonSignature(body, sign(body).toUpperCase(), secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifyPatreonSignature(body, sign(body, 'other'), secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    expect(verifyPatreonSignature(Buffer.from('{}'), sign(body), secret)).toBe(false);
  });

  it('rejects a SHA-256 signature', () => {
    const sha256 = crypto.createHmac('sha256', secret).update(body).digest('hex');
    expect(verifyPatreonSignature(body, sha256, secret)).toBe(false);
  });

  it('rejects missing signature or secret', () => {
    expect(verifyPatreonSignature(body, undefined, secret)).toBe(false);
    expect(verifyPatreonSignature(body, '', secret)).toBe(false);
    expect(verifyPatreonSignature(body, sign(body), undefined)).toBe(false);
    expect(verifyPatreonSignature(body, sign(body), '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body);
    expect(verifyPatreonSignature(body, sig.slice(0, -1), secret)).toBe(false); // short
    expect(verifyPatreonSignature(body, sig + '0', secret)).toBe(false); // long
    expect(verifyPatreonSignature(body, sig.slice(0, 31) + 'g', secret)).toBe(false); // non-hex
    expect(verifyPatreonSignature(body, 'md5=' + sig, secret)).toBe(false); // prefix
    expect(verifyPatreonSignature(body, ` ${sig}`, secret)).toBe(false); // whitespace
    expect(verifyPatreonSignature(body, `${sig},${sig}`, secret)).toBe(false); // list-like
    expect(verifyPatreonSignature(body, ['a'], secret)).toBe(false); // repeated header
  });
});

describe('POST /webhooks/patreon', () => {
  const body = JSON.stringify(memberPayload);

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
    const raw = '{ "data": { "type": "member",  "id": "abc", "attributes": { "full_name": "Zoë Ünïcode" } }, "included": [] }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await send(body.replace('500', '50000'), { signature: sign(body) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const res = await send(body, { signature: sign(body, 'wrong_secret') });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await send(body, { signature: 'not-hex' });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature header is missing', async () => {
    const res = await send(body, { signature: null });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the secret is not configured', async () => {
    const saved = process.env.PATREON_WEBHOOK_SECRET;
    delete process.env.PATREON_WEBHOOK_SECRET;
    try {
      const res = await send(body);
      expect(res.status).toBe(401);
    } finally {
      process.env.PATREON_WEBHOOK_SECRET = saved;
    }
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it('acknowledges a valid webhook without an event header', async () => {
    const res = await send(body, { event: null });
    expect(res.status).toBe(200);
  });

  it.each([
    'members:create', 'members:update', 'members:delete',
    'members:pledge:create', 'members:pledge:update', 'members:pledge:delete',
    'posts:publish', 'posts:update', 'posts:delete', 'something:new',
  ])('acknowledges %s', async (event) => {
    const res = await send(body, { event });
    expect(res.status).toBe(200);
  });

  it('handles a post payload', async () => {
    const post = JSON.stringify({
      data: { type: 'post', id: '1', attributes: { title: 'Hello', url: '/posts/hello-1' } },
    });
    const res = await send(post, { event: 'posts:publish' });
    expect(res.status).toBe(200);
  });
});

describe('GET /health', () => {
  it('returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
