const crypto = require('crypto');
const request = require('supertest');

// Set the test secret before importing the app
process.env.VAPI_WEBHOOK_SECRET = 'test_vapi_hmac_secret';

const { app, verifyVapiSignature } = require('../src/index');

const SECRET = process.env.VAPI_WEBHOOK_SECRET;

// Build a Vapi delivery body. The event type is NESTED at message.type.
function message(type, extra = {}) {
  return { message: { type, call: { id: 'call_123' }, timestamp: 1712345678000, ...extra } };
}

// Sign like a Vapi HMAC credential on its defaults: hex HMAC-SHA256 of `{x-timestamp}.{body}`.
function sign(rawBody, timestamp, secret = SECRET) {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

function post(body, { secret = SECRET, timestamp = String(Date.now()), signature } = {}) {
  const rawBody = JSON.stringify(body);
  const req = request(app)
    .post('/webhooks/vapi')
    .set('Content-Type', 'application/json')
    .set('x-timestamp', timestamp);
  if (secret !== null) req.set('x-signature', signature || sign(rawBody, timestamp, secret));
  return req.send(rawBody);
}

describe('verifyVapiSignature', () => {
  const rawBody = JSON.stringify(message('status-update', { status: 'ended' }));
  const timestamp = '1712345678123';

  it('accepts the default {timestamp}.{body} signature', () => {
    const headers = { 'x-timestamp': timestamp, 'x-signature': sign(rawBody, timestamp) };
    expect(verifyVapiSignature(rawBody, headers, SECRET)).toBe(true);
  });

  it('accepts a {body} signature when the credential uses that format', () => {
    const signature = crypto.createHmac('sha256', SECRET).update(rawBody).digest('hex');
    expect(
      verifyVapiSignature(rawBody, { 'x-signature': signature }, SECRET, { payloadFormat: '{body}' })
    ).toBe(true);
  });

  it('supports sha512 and base64 credentials', () => {
    const signature = crypto
      .createHmac('sha512', SECRET)
      .update(`${timestamp}.${rawBody}`)
      .digest('base64');
    const headers = { 'x-timestamp': timestamp, 'x-signature': signature };
    expect(
      verifyVapiSignature(rawBody, headers, SECRET, { algorithm: 'sha512', encoding: 'base64' })
    ).toBe(true);
  });

  it('rejects a tampered body', () => {
    const headers = { 'x-timestamp': timestamp, 'x-signature': sign(rawBody, timestamp) };
    expect(verifyVapiSignature(rawBody.replace('ended', 'queued'), headers, SECRET)).toBe(false);
  });

  it('rejects a changed timestamp', () => {
    const headers = { 'x-timestamp': '1712345678999', 'x-signature': sign(rawBody, timestamp) };
    expect(verifyVapiSignature(rawBody, headers, SECRET)).toBe(false);
  });

  it('rejects a missing x-timestamp on the default format', () => {
    expect(verifyVapiSignature(rawBody, { 'x-signature': sign(rawBody, timestamp) }, SECRET)).toBe(
      false
    );
  });

  it('rejects the wrong secret, and a length mismatch without throwing', () => {
    const wrong = { 'x-timestamp': timestamp, 'x-signature': sign(rawBody, timestamp, 'nope') };
    expect(verifyVapiSignature(rawBody, wrong, SECRET)).toBe(false);
    expect(verifyVapiSignature(rawBody, { 'x-timestamp': timestamp, 'x-signature': 'abc' }, SECRET)).toBe(
      false
    );
  });
});

describe('POST /webhooks/vapi: verification', () => {
  it('returns 401 with no signature', async () => {
    const res = await post(message('status-update'), { secret: null });
    expect(res.status).toBe(401);
  });

  it('returns 401 with a signature from the wrong secret', async () => {
    const res = await post(message('status-update'), { secret: 'wrong_secret' });
    expect(res.status).toBe(401);
  });
});

describe('POST /webhooks/vapi: informational types', () => {
  it('acknowledges status-update with 200', async () => {
    const res = await post(message('status-update', { status: 'in-progress' }));
    expect(res.status).toBe(200);
    expect(res.text).toBe('OK');
  });

  it('acknowledges end-of-call-report with 200', async () => {
    const res = await post(message('end-of-call-report', { endedReason: 'hangup', cost: 0.03 }));
    expect(res.status).toBe(200);
  });

  it('acknowledges an unknown type with 200', async () => {
    const res = await post(message('some-future-message'));
    expect(res.status).toBe(200);
  });
});

describe('POST /webhooks/vapi: request/response types', () => {
  it('answers assistant-request with an assistantId body', async () => {
    const res = await post(message('assistant-request'));
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('assistantId');
  });

  it('answers tool-calls with one result per toolCall', async () => {
    const body = message('tool-calls', {
      toolCallList: [
        { id: 'tc_1', type: 'function', function: { name: 'get_weather', arguments: {} } },
        { id: 'tc_2', type: 'function', function: { name: 'get_time', arguments: {} } },
      ],
    });
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(2);
    expect(res.body.results[0]).toMatchObject({ name: 'get_weather', toolCallId: 'tc_1' });
  });

  it('answers transfer-destination-request with a destination', async () => {
    const res = await post(message('transfer-destination-request'));
    expect(res.status).toBe(200);
    expect(res.body.destination).toBeDefined();
  });

  it('answers knowledge-base-request with a documents array', async () => {
    const res = await post(message('knowledge-base-request'));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.documents)).toBe(true);
  });

  it('answers handoff-destination-request with an assistant destination', async () => {
    const res = await post(message('handoff-destination-request'));
    expect(res.status).toBe(200);
    expect(res.body.destination).toMatchObject({ type: 'assistant' });
  });
});

describe('GET /health', () => {
  it('returns health status', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
