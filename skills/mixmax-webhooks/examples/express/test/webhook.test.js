const request = require('supertest');
const crypto = require('crypto');

// Mixmax secrets are "whsec_" + base64 of the HMAC key.
// This one is Mixmax's published placeholder (32 zero bytes), not a real secret.
const SECRET = 'whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

// Set test environment variables before importing app
process.env.MIXMAX_WEBHOOK_SECRET = SECRET;
delete process.env.MIXMAX_WEBHOOK_TOLERANCE_SECONDS;

const { app, verifyMixmaxSignature, isTimestampFresh, signingKey } = require('../src/index');

// Published test vector (https://developer.mixmax.com/reference/verifying-webhooks)
const VECTOR = {
  webhookId: '00000000-0000-4000-8000-000000000000',
  timestamp: '1791468381',
  body: '{"eventName":"call:recording-available","eventId":"65f000000000000000000001:recording-available","callId":"65f000000000000000000001","userId":"65f000000000000000000002","workspaceId":"65f000000000000000000003","recordingStartedAt":"2026-10-08T14:03:11.000Z","recordingDurationSeconds":184,"occurredAt":"2026-10-08T14:06:20.412Z","recordingUrl":"https://api.mixmax.com/v1/calls/65f000000000000000000001/recording"}',
  signature: 'v1,97yqJFN2Tx0WlGgkygjuwQaZHhjsIy1E+eP6ejjShHk=',
};

// Doc example payload (call:completed)
const callCompleted = {
  eventName: 'call:completed',
  callId: '65f000000000000000000001',
  userId: '65f000000000000000000002',
  created: 1791468184512,
  fromPhoneNumber: { phoneNumber: '+15555550100', friendlyName: '(555) 555-0100' },
  phoneNumber: '+15555550123',
  email: 'contact@example.com',
  fullName: 'Example Contact',
  startedAt: '2026-10-08T14:03:05.000Z',
  completedAt: '2026-10-08T14:06:15.000Z',
};

/** "v1," + base64(HMAC-SHA256(base64decode(secret sans whsec_), "id.timestamp.body")) */
function sign(body, webhookId, timestamp, secret = SECRET) {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const digest = crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(`${webhookId}.${timestamp}.`), Buffer.from(body)]))
    .digest('base64');
  return `v1,${digest}`;
}

function send(body, opts = {}) {
  const webhookId = opts.webhookId === undefined ? crypto.randomUUID() : opts.webhookId;
  const timestamp = opts.timestamp === undefined ? String(Math.floor(Date.now() / 1000)) : opts.timestamp;
  const signature = opts.signature === undefined ? sign(body, webhookId ?? '', timestamp ?? '') : opts.signature;
  const req = request(app).post('/webhooks/mixmax').set('Content-Type', opts.contentType || 'application/json');
  if (webhookId !== null) req.set('X-Mixmax-Webhook-Id', webhookId);
  if (timestamp !== null) req.set('X-Mixmax-Timestamp', timestamp);
  if (signature !== null) req.set('X-Mixmax-Signature', signature);
  return req.send(body);
}

describe('verifyMixmaxSignature', () => {
  const id = VECTOR.webhookId;
  const ts = VECTOR.timestamp;
  const body = Buffer.from(VECTOR.body);

  it('matches the published test vector', () => {
    expect(sign(VECTOR.body, id, ts)).toBe(VECTOR.signature);
    expect(verifyMixmaxSignature(body, id, ts, VECTOR.signature, SECRET)).toBe(true);
  });

  it('accepts a secret without the whsec_ prefix', () => {
    expect(verifyMixmaxSignature(body, id, ts, VECTOR.signature, SECRET.slice(6))).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    const other = 'whsec_' + Buffer.from('another-secret-key-of-32-bytes!!').toString('base64');
    expect(verifyMixmaxSignature(body, id, ts, sign(VECTOR.body, id, ts, other), SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, id, ts, VECTOR.signature, other)).toBe(false);
  });

  it('rejects a tampered body, id or timestamp', () => {
    expect(verifyMixmaxSignature(Buffer.from(VECTOR.body + ' '), id, ts, VECTOR.signature, SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, '00000000-0000-4000-8000-000000000001', ts, VECTOR.signature, SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, id, '1791468382', VECTOR.signature, SECRET)).toBe(false);
  });

  it('rejects missing values', () => {
    expect(verifyMixmaxSignature(body, undefined, ts, VECTOR.signature, SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, '', ts, VECTOR.signature, SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, id, undefined, VECTOR.signature, SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, id, '', VECTOR.signature, SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, id, ts, undefined, SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, id, ts, '', SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, id, ts, VECTOR.signature, undefined)).toBe(false);
    expect(verifyMixmaxSignature(body, id, ts, VECTOR.signature, 'whsec_')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const digest = VECTOR.signature.slice(3);
    expect(verifyMixmaxSignature(body, id, ts, digest, SECRET)).toBe(false); // no v1, prefix
    expect(verifyMixmaxSignature(body, id, ts, 'v2,' + digest, SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, id, ts, 'v1,' + digest.slice(0, -1), SECRET)).toBe(false); // unpadded
    expect(verifyMixmaxSignature(body, id, ts, 'v1,' + digest.slice(0, 42) + '!=', SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, id, ts, VECTOR.signature + ' ' + VECTOR.signature, SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, id, ts, ' ' + VECTOR.signature, SECRET)).toBe(false);
    expect(verifyMixmaxSignature(body, id, ts, VECTOR.signature.toLowerCase(), SECRET)).toBe(false);
  });

  it('rejects a malformed secret', () => {
    expect(signingKey('whsec_not base64!')).toBeNull();
    expect(verifyMixmaxSignature(body, id, ts, VECTOR.signature, 'whsec_not base64!')).toBe(false);
  });
});

describe('isTimestampFresh', () => {
  const now = 1791468381;

  it('is off by default', () => {
    expect(isTimestampFresh('1', undefined, now)).toBe(true);
    expect(isTimestampFresh('1', 0, now)).toBe(true);
    expect(isTimestampFresh('1', NaN, now)).toBe(true);
  });

  it('uses seconds when enabled', () => {
    expect(isTimestampFresh(String(now - 299), 300, now)).toBe(true);
    expect(isTimestampFresh(String(now - 301), 300, now)).toBe(false);
    expect(isTimestampFresh(String(now + 301), 300, now)).toBe(false);
    expect(isTimestampFresh('not-a-number', 300, now)).toBe(false);
  });
});

describe('POST /webhooks/mixmax', () => {
  const body = JSON.stringify(callCompleted);

  it('accepts the published test vector delivery', async () => {
    const res = await send(VECTOR.body, VECTOR);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('returns 200 for a valid webhook', async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies whose whitespace and non-ASCII bytes would not survive re-serialization', async () => {
    const raw = '{ "eventName": "call:started",  "callId": "65f000000000000000000001", "fullName": "Zoë Exämple" }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await send(body, { timestamp: '1700000000' });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await send(VECTOR.body.replace('184', '185'), { ...VECTOR });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const id = crypto.randomUUID();
    const ts = String(Math.floor(Date.now() / 1000));
    const wrong = sign(body, id, ts, 'whsec_' + Buffer.from('wrong').toString('base64'));
    const res = await send(body, { webhookId: id, timestamp: ts, signature: wrong });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await send(body, { signature: 'v1,not-base64' });
    expect(res.status).toBe(401);
  });

  it.each(['signature', 'timestamp', 'webhookId'])('returns 401 when the %s header is missing', async (header) => {
    const res = await send(body, { [header]: null });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it.each([
    'call:recording-available', 'call:started', 'call:completed',
    'message:received', 'opened', 'something:new',
  ])('acknowledges %s', async (eventName) => {
    const res = await send(JSON.stringify({ ...callCompleted, eventName }));
    expect(res.status).toBe(200);
  });

  it('acknowledges a custom payload without eventName', async () => {
    const res = await send(JSON.stringify({ hello: 'world' }));
    expect(res.status).toBe(200);
  });

  it('acknowledges a "Send test event" delivery', async () => {
    const res = await send(JSON.stringify({ eventName: 'call:recording-available', test: true }));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.MIXMAX_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.MIXMAX_WEBHOOK_TOLERANCE_SECONDS; });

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

describe('GET /health', () => {
  it('returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
