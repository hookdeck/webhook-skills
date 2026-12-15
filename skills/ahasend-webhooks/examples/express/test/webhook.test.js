const request = require('supertest');
const crypto = require('crypto');

// AhaSend secrets are used as-is: the whole string, prefix included, is the HMAC key
process.env.AHASEND_WEBHOOK_SECRET = 'aha-whsec-k7Qm2pX9vR4tY8wZ1nB6cD3fG5hJ0lMs';
delete process.env.AHASEND_WEBHOOK_TOLERANCE_SECONDS;

const { app, verifyAhaSendSignature, isTimestampFresh } = require('../src/index');

const secret = process.env.AHASEND_WEBHOOK_SECRET;

// Known-answer vector, cross-checked against the official @ahasend/sdk 0.9.0 WebhookVerifier
const VECTOR = {
  secret: 'aha-whsec-k7Qm2pX9vR4tY8wZ1nB6cD3fG5hJ0lMs',
  id: 'msg_2mLWq8n4ZB9xG3kJ7pR5tV1yC6dF',
  timestamp: '1746525916',
  body: '{"type":"message.delivered","webhook_id":"abe11757-2886-4b55-96f1-0e0afc95795a","timestamp":"2025-05-06T10:05:16.687031577Z","data":{"account_id":"4cdd7bdd-294e-4762-892f-83d40abf5a87","event":"on_delivered","from":"sender@example.com","recipient":"recipient@example.com","subject":"Welcome to our service","message_id_header":"<message-id-12345@localhost>","id":"019a0c3e-7c3e-7b2a-9d4e-5f6a7b8c9d0e"}}',
  signature: 'v1,W46FBJaLm4IlsMMNXU138cDvoZK4wrzitNLSKSZ9zS4=',
};

// Example payload from AhaSend's message.bounced reference
const bouncedPayload = {
  type: 'message.bounced',
  webhook_id: 'abe11757-2886-4b55-96f1-0e0afc95795a',
  timestamp: '2024-05-06T10:05:16.687031577Z',
  data: {
    account_id: '4cdd7bdd-294e-4762-892f-83d40abf5a87',
    event: 'on_bounced',
    from: 'sender@example.com',
    recipient: 'recipient@example.com',
    subject: 'Welcome to our service',
    message_id_header: '<message-id-12345@localhost>',
    id: '019a0c3e-7c3e-7b2a-9d4e-5f6a7b8c9d0e',
    delivery_attempt: {
      classification: 'InvalidRecipient',
      smtp_code: 550,
      enhanced_status_code: '5.1.1',
      response: 'The email account that you tried to reach does not exist',
      command: 'RCPT TO',
    },
  },
};
const body = JSON.stringify(bouncedPayload);

/** base64(HMAC-SHA256(whole secret as UTF-8, "<id>.<timestamp>.<body>")) */
function sign(rawBody, id, timestamp, key = secret) {
  return crypto.createHmac('sha256', key).update(`${id}.${timestamp}.`).update(rawBody).digest('base64');
}

const nowTs = () => String(Math.floor(Date.now() / 1000));

function send(rawBody, opts = {}) {
  const id = opts.id === undefined ? 'msg_test_123' : opts.id;
  const timestamp = opts.timestamp === undefined ? nowTs() : opts.timestamp;
  const signature =
    opts.signature === undefined ? `v1,${sign(rawBody, id ?? '', timestamp ?? '')}` : opts.signature;
  const req = request(app)
    .post('/webhooks/ahasend')
    .set('Content-Type', opts.contentType || 'application/json');
  if (id !== null) req.set('webhook-id', id);
  if (timestamp !== null) req.set('webhook-timestamp', timestamp);
  if (signature !== null) req.set('webhook-signature', signature);
  return req.send(rawBody);
}

describe('verifyAhaSendSignature', () => {
  const id = 'msg_test_123';
  const ts = '1700000000';
  const raw = Buffer.from(body);
  const sig = `v1,${sign(raw, id, ts)}`;

  it('matches the known-answer vector', () => {
    expect(
      verifyAhaSendSignature(Buffer.from(VECTOR.body), VECTOR.id, VECTOR.timestamp, VECTOR.signature, VECTOR.secret)
    ).toBe(true);
  });

  it('accepts a valid signature', () => {
    expect(verifyAhaSendSignature(raw, id, ts, sig, secret)).toBe(true);
  });

  it('accepts when any entry in a space-separated list matches', () => {
    const other = `v1,${sign(raw, id, ts, 'aha-whsec-old')}`;
    expect(verifyAhaSendSignature(raw, id, ts, `${other} ${sig}`, secret)).toBe(true);
    expect(verifyAhaSendSignature(raw, id, ts, `v2,abc ${sig}`, secret)).toBe(true);
  });

  it('rejects a tampered body, id or timestamp', () => {
    expect(verifyAhaSendSignature(Buffer.from('{}'), id, ts, sig, secret)).toBe(false);
    expect(verifyAhaSendSignature(raw, 'msg_other', ts, sig, secret)).toBe(false);
    expect(verifyAhaSendSignature(raw, id, '1700000001', sig, secret)).toBe(false);
  });

  it('rejects a wrong secret', () => {
    expect(verifyAhaSendSignature(raw, id, ts, sig, 'aha-whsec-wrong')).toBe(false);
  });

  it('rejects a key with the prefix stripped or base64-decoded', () => {
    const stripped = secret.replace(/^aha-whsec-/, '');
    expect(verifyAhaSendSignature(raw, id, ts, `v1,${sign(raw, id, ts, stripped)}`, secret)).toBe(false);
    const decoded = Buffer.from(stripped, 'base64');
    expect(verifyAhaSendSignature(raw, id, ts, `v1,${sign(raw, id, ts, decoded)}`, secret)).toBe(false);
  });

  it('rejects missing values', () => {
    expect(verifyAhaSendSignature(raw, undefined, ts, sig, secret)).toBe(false);
    expect(verifyAhaSendSignature(raw, id, undefined, sig, secret)).toBe(false);
    expect(verifyAhaSendSignature(raw, id, ts, undefined, secret)).toBe(false);
    expect(verifyAhaSendSignature(raw, id, ts, '', secret)).toBe(false);
    expect(verifyAhaSendSignature(raw, id, ts, sig, undefined)).toBe(false);
    expect(verifyAhaSendSignature(raw, id, ts, sig, '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const b64 = sig.slice(3);
    expect(verifyAhaSendSignature(raw, id, ts, b64, secret)).toBe(false); // no version
    expect(verifyAhaSendSignature(raw, id, ts, `v2,${b64}`, secret)).toBe(false); // wrong version
    expect(verifyAhaSendSignature(raw, id, ts, `v1,${b64.slice(0, -1)}`, secret)).toBe(false); // short
    expect(verifyAhaSendSignature(raw, id, ts, `v1,${b64.replace(/=$/, '')}`, secret)).toBe(false);
    expect(verifyAhaSendSignature(raw, id, ts, `v1,${b64.slice(0, 43)}!`, secret)).toBe(false);
    expect(verifyAhaSendSignature(raw, id, ts, `v1,${b64}${b64}`, secret)).toBe(false);
    expect(verifyAhaSendSignature(raw, id, ts, `v1,${b64.toLowerCase()}`, secret)).toBe(false);
    expect(verifyAhaSendSignature(raw, id, ts, ['a', 'b'], secret)).toBe(false); // duplicated header
  });
});

describe('isTimestampFresh', () => {
  const now = 1700000000;

  it('is off by default', () => {
    expect(isTimestampFresh('1', 0, now)).toBe(true);
    expect(isTimestampFresh('1', undefined, now)).toBe(true);
  });

  it('checks both directions in seconds when enabled', () => {
    expect(isTimestampFresh(String(now - 299), 300, now)).toBe(true);
    expect(isTimestampFresh(String(now - 301), 300, now)).toBe(false);
    expect(isTimestampFresh(String(now + 301), 300, now)).toBe(false);
    expect(isTimestampFresh('not-a-number', 300, now)).toBe(false);
  });
});

describe('POST /webhooks/ahasend', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('accepts the known-answer vector (old timestamp, tolerance off)', async () => {
    expect(VECTOR.secret).toBe(secret);
    const res = await send(VECTOR.body, {
      id: VECTOR.id,
      timestamp: VECTOR.timestamp,
      signature: VECTOR.signature,
    });
    expect(res.status).toBe(200);
  });

  it('accepts any content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "type": "message.delivered",  "data": { "recipient": "héllo@example.com" } }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await send(body, { timestamp: '1700000000' });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const signature = `v1,${sign(body, 'msg_test_123', nowTs())}`;
    const res = await send(body.replace('recipient@', 'attacker@'), { signature });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a wrong secret', async () => {
    const ts = nowTs();
    const res = await send(body, { timestamp: ts, signature: `v1,${sign(body, 'msg_test_123', ts, 'aha-whsec-wrong')}` });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await send(body, { signature: 'v1,not-base64' });
    expect(res.status).toBe(401);
  });

  it.each(['webhook-signature', 'webhook-id', 'webhook-timestamp'])(
    'returns 401 when %s is missing',
    async (header) => {
      const key = { 'webhook-signature': 'signature', 'webhook-id': 'id', 'webhook-timestamp': 'timestamp' }[header];
      const res = await send(body, { [key]: null });
      expect(res.status).toBe(401);
    }
  );

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it.each([
    'message.reception', 'message.delivered', 'message.transient_error', 'message.failed',
    'message.bounced', 'message.suppressed', 'message.opened', 'message.clicked',
    'suppression.created', 'contact.updated', 'something.new',
  ])('acknowledges %s', async (type) => {
    const res = await send(JSON.stringify({ ...bouncedPayload, type }));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.AHASEND_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.AHASEND_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await send(body);
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const res = await send(body, { timestamp: String(Math.floor(Date.now() / 1000) - 3600) });
      expect(res.status).toBe(401);
    });
  });
});
