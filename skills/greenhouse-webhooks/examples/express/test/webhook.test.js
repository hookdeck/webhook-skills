const request = require('supertest');
const crypto = require('crypto');

// Greenhouse Secret keys are free-form strings you type when creating the web hook
process.env.GREENHOUSE_WEBHOOK_SECRET = 'test_greenhouse_secret_key';

const { app, verifyGreenhouseSignature } = require('../src/index');

const secret = process.env.GREENHOUSE_WEBHOOK_SECRET;

// Trimmed from the docs' "Candidate stage change" example
const stageChangePayload = {
  action: 'candidate_stage_change',
  payload: {
    application: {
      id: 265277,
      status: 'active',
      current_stage: { id: 71416, name: 'Assessment' },
      candidate: { id: 265772, first_name: 'Giuseppe', last_name: 'Hurley' },
      jobs: [{ id: 3485, name: 'Designer' }],
    },
  },
};

/** "sha256 " + hex(HMAC-SHA256(secret, rawBody)) */
function sign(body, key = secret) {
  return 'sha256 ' + crypto.createHmac('sha256', key).update(Buffer.from(body)).digest('hex');
}

function send(body, { signature, contentType = 'application/json' } = {}) {
  const req = request(app)
    .post('/webhooks/greenhouse')
    .set('Content-Type', contentType)
    .set('Greenhouse-Event-ID', 'a1b2c3d4-0000-4000-8000-000000000000');
  if (signature !== null) req.set('Signature', signature ?? sign(body));
  return req.send(body);
}

describe('verifyGreenhouseSignature', () => {
  const body = Buffer.from(JSON.stringify(stageChangePayload));

  it('accepts a valid signature', () => {
    expect(verifyGreenhouseSignature(body, sign(body), secret)).toBe(true);
  });

  it('accepts uppercase hex (same digest bytes)', () => {
    const sig = sign(body);
    expect(verifyGreenhouseSignature(body, 'sha256 ' + sig.slice(7).toUpperCase(), secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifyGreenhouseSignature(body, sign(body, 'wrong_secret'), secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    const tampered = Buffer.from(body.toString().replace('Assessment', 'Offer'));
    expect(verifyGreenhouseSignature(tampered, sign(body), secret)).toBe(false);
  });

  it('rejects missing signature or secret', () => {
    expect(verifyGreenhouseSignature(body, undefined, secret)).toBe(false);
    expect(verifyGreenhouseSignature(body, '', secret)).toBe(false);
    expect(verifyGreenhouseSignature(body, sign(body), undefined)).toBe(false);
    expect(verifyGreenhouseSignature(body, sign(body), '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body);
    const hex = sig.slice(7);
    expect(verifyGreenhouseSignature(body, hex, secret)).toBe(false); // no prefix
    expect(verifyGreenhouseSignature(body, 'sha256=' + hex, secret)).toBe(false); // wrong separator
    expect(verifyGreenhouseSignature(body, 'sha256  ' + hex, secret)).toBe(false); // two spaces
    expect(verifyGreenhouseSignature(body, ' ' + sig, secret)).toBe(false); // leading space
    expect(verifyGreenhouseSignature(body, sig + ' ', secret)).toBe(false); // trailing space
    expect(verifyGreenhouseSignature(body, 'SHA256 ' + hex, secret)).toBe(false); // prefix case
    expect(verifyGreenhouseSignature(body, 'sha1 ' + hex, secret)).toBe(false); // other algorithm
    expect(verifyGreenhouseSignature(body, sig.slice(0, -1), secret)).toBe(false); // short
    expect(verifyGreenhouseSignature(body, sig + '0', secret)).toBe(false); // long
    expect(verifyGreenhouseSignature(body, sig.slice(0, -1) + 'g', secret)).toBe(false); // non-hex
    expect(verifyGreenhouseSignature(body, `${sig}, ${sig}`, secret)).toBe(false); // list
  });
});

describe('POST /webhooks/greenhouse', () => {
  const body = JSON.stringify(stageChangePayload);

  it('returns 200 for a valid webhook', async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies escaped Unicode and whitespace exactly as sent', async () => {
    // Greenhouse escapes HTML as <...; re-serializing would change these bytes
    const raw = '{"action":"job_post_updated",  "payload":{"id":123,"title":"Désigner","content":"\\u003cp\\u003ehello\\u003c/p\\u003e"}}';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await send(body.replace('Assessment', 'Offer'), { signature: sign(body) });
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

  it('returns 401 when the Signature header is missing', async () => {
    const res = await send(body, { signature: null });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it.each([
    'new_candidate_application', 'candidate_stage_change', 'hire_candidate',
    'reject_candidate', 'offer_created', 'interview_scheduled', 'job_created', 'ping',
  ])('acknowledges %s with 200', async (action) => {
    const res = await send(JSON.stringify({ ...stageChangePayload, action }));
    expect(res.status).toBe(200);
  });

  it('handles hire_candidate with an offer', async () => {
    const hire = {
      action: 'hire_candidate',
      payload: {
        application: {
          id: 46194062,
          status: 'hired',
          candidate: { id: 35897443, first_name: 'Johnny', last_name: 'Smith' },
          offer: { id: 2345, starts_at: '2017-12-31' },
        },
      },
    };
    const res = await send(JSON.stringify(hire));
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
