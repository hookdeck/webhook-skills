const request = require('supertest');
const crypto = require('crypto');

// Set test environment variables before importing app.
// Juro's secret key is whatever you enter on the webhook; it is used as UTF-8, not decoded.
process.env.JURO_WEBHOOK_SECRET = 'test_juro_secret_key';

const { app, verifyJuroSignature } = require('../src/index');

const secret = process.env.JURO_WEBHOOK_SECRET;

// Based on Juro's documented example contract event body
const signedPayload = {
  event: {
    type: 'contract.signed',
    by: { email: 'user@juro.com', name: 'Name Surname', side: 'internal' },
  },
  contract: {
    id: '5de92ae0bb0bf42c5ce2fe7c',
    name: 'Infinity industries',
    status: 'signed',
    template: { id: '5de9227402e24204247757c4', name: 'Infinity template' },
  },
};

/** "sha256 " + hex(HMAC-SHA256(secret, rawBody)), as Juro documents */
function sign(body, key = secret) {
  return 'sha256 ' + crypto.createHmac('sha256', key).update(body).digest('hex');
}

function send(body, { signature, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/juro').set('Content-Type', contentType);
  const sig = signature === undefined ? sign(body) : signature;
  if (sig !== null) req.set('signature', sig);
  return req.send(body);
}

describe('verifyJuroSignature', () => {
  const body = Buffer.from(JSON.stringify(signedPayload));

  it('accepts a valid signature', () => {
    expect(verifyJuroSignature(body, sign(body), secret)).toBe(true);
  });

  it('matches the documented algorithm (createHmac sha256, hex)', () => {
    const hash = crypto.createHmac('sha256', secret).update(body).digest('hex');
    expect(verifyJuroSignature(body, `sha256 ${hash}`, secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifyJuroSignature(body, sign(body, 'wrong_secret'), secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    const tampered = Buffer.from(JSON.stringify({ ...signedPayload, contract: { id: 'other' } }));
    expect(verifyJuroSignature(tampered, sign(body), secret)).toBe(false);
  });

  it('rejects missing signature or secret', () => {
    expect(verifyJuroSignature(body, undefined, secret)).toBe(false);
    expect(verifyJuroSignature(body, '', secret)).toBe(false);
    expect(verifyJuroSignature(body, sign(body), undefined)).toBe(false);
    expect(verifyJuroSignature(body, sign(body), '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body);
    const hex = sig.slice(7);
    expect(verifyJuroSignature(body, hex, secret)).toBe(false); // no prefix
    expect(verifyJuroSignature(body, 'sha256=' + hex, secret)).toBe(false); // GitHub-style prefix
    expect(verifyJuroSignature(body, 'sha256  ' + hex, secret)).toBe(false); // two spaces
    expect(verifyJuroSignature(body, sig.slice(0, -1), secret)).toBe(false); // short
    expect(verifyJuroSignature(body, sig + '0', secret)).toBe(false); // long
    expect(verifyJuroSignature(body, sig.slice(0, -1) + 'g', secret)).toBe(false); // non-hex
    expect(verifyJuroSignature(body, sig + '\n', secret)).toBe(false);
    expect(verifyJuroSignature(body, 'sha256 ' + 'é'.repeat(64), secret)).toBe(false);
    expect(verifyJuroSignature(body, 'sha256 ' + Buffer.from(hex, 'hex').toString('base64'), secret)).toBe(false);
  });

  it('expects lowercase hex', () => {
    expect(verifyJuroSignature(body, 'sha256 ' + sign(body).slice(7).toUpperCase(), secret)).toBe(false);
  });
});

describe('POST /webhooks/juro', () => {
  const body = JSON.stringify(signedPayload);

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
    const raw = '{ "event": { "type": "contract.created" },  "contract": { "id": "5de92ae0bb0bf42c5ce2fe7c", "name": "Société Générale" } }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await send(body.replace('Infinity', 'Infinitx'), { signature: sign(body) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const res = await send(body, { signature: sign(body, 'wrong_secret') });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await send(body, { signature: 'sha256=not-hex' });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature header is missing', async () => {
    const res = await send(body, { signature: null });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the secret is not configured', async () => {
    const saved = process.env.JURO_WEBHOOK_SECRET;
    delete process.env.JURO_WEBHOOK_SECRET;
    try {
      const res = await send(body);
      expect(res.status).toBe(401);
    } finally {
      process.env.JURO_WEBHOOK_SECRET = saved;
    }
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it.each([
    'contract.created', 'contract.signed', 'contract.approval_requested',
    'contract.approval_process_finished', 'contract.commented', 'something.new',
  ])('acknowledges %s', async (type) => {
    const res = await send(JSON.stringify({ ...signedPayload, event: { type } }));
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
