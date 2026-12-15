const request = require('supertest');
const crypto = require('crypto');

// The secret is the custom webhook secret (or the company API key), used as UTF-8
process.env.XOBIN_WEBHOOK_SECRET = 'company-wide-signing-secret';

const { app, verifyXobinSignature } = require('../src/index');

const secret = process.env.XOBIN_WEBHOOK_SECRET;

// Known-answer vector, computed with the verify_webhook function from Xobin's docs
const VECTOR_BODY = '{"event":"tracks.applicant.completed","event_id":"550e8400-e29b-41d4-a716-446655440000"}';
const VECTOR_SIGNATURE = 'YhiQiOYbFEhB3AzGZe5PBP04m_5Zs8Pq5DU2P4OX49M';

// Trimmed from the sample payload in Xobin's docs
const applicantPayload = {
  event: 'tracks.applicant.completed',
  event_id: '550e8400-e29b-41d4-a716-446655440000',
  occurred_at: '2026-07-06T10:30:00+00:00',
  company_id: 123,
  track: { id: 456, title: 'Backend Engineer', job_details: {} },
  stage: { stage_id: '65a1b2c3d4e5f6789abcdef0', name: 'Applied', type: 'job', color: '#4CAF50', source_id: null },
  applicant: {
    application_id: 789,
    candidate_id: 101,
    name: 'Jane Candidate',
    email: 'jane@example.com',
    invite_status: 'Completed',
    fit_score: 82,
    fields: [],
  },
  source: 'public_apply',
};

/** base64url(HMAC-SHA256(secret, rawBody)), unpadded */
function sign(body, key = secret) {
  return crypto.createHmac('sha256', key).update(Buffer.from(body)).digest('base64url');
}

function send(body, { signature, event, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/xobin').set('Content-Type', contentType);
  if (signature !== null) req.set('x-xobin-signature', signature ?? sign(body));
  if (event) req.set('x-xobin-event', event);
  req.set('x-company-id', '123');
  return req.send(body);
}

/** Standard padded base64 of the same digest (what Xobin does NOT send) */
function toStandardBase64(sig) {
  return sig.replace(/-/g, '+').replace(/_/g, '/') + '=';
}

describe('verifyXobinSignature', () => {
  const body = Buffer.from(JSON.stringify(applicantPayload));

  it('matches the known-answer vector', () => {
    expect(sign(VECTOR_BODY)).toBe(VECTOR_SIGNATURE);
    expect(verifyXobinSignature(Buffer.from(VECTOR_BODY), VECTOR_SIGNATURE, secret)).toBe(true);
  });

  it('accepts a valid signature', () => {
    expect(verifyXobinSignature(body, sign(body), secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifyXobinSignature(body, sign(body, 'wrong_secret'), secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    const tampered = Buffer.from(JSON.stringify({ ...applicantPayload, company_id: 999 }));
    expect(verifyXobinSignature(tampered, sign(body), secret)).toBe(false);
  });

  it('rejects missing signature or secret', () => {
    const sig = sign(body);
    expect(verifyXobinSignature(body, undefined, secret)).toBe(false);
    expect(verifyXobinSignature(body, '', secret)).toBe(false);
    expect(verifyXobinSignature(body, sig, undefined)).toBe(false);
    expect(verifyXobinSignature(body, sig, '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    expect(verifyXobinSignature(Buffer.from(VECTOR_BODY), toStandardBase64(VECTOR_SIGNATURE), secret)).toBe(false); // padded, +/
    expect(verifyXobinSignature(Buffer.from(VECTOR_BODY), VECTOR_SIGNATURE + '=', secret)).toBe(false); // padded
    expect(verifyXobinSignature(Buffer.from(VECTOR_BODY), VECTOR_SIGNATURE.slice(0, -1), secret)).toBe(false); // short
    expect(verifyXobinSignature(Buffer.from(VECTOR_BODY), ' ' + VECTOR_SIGNATURE, secret)).toBe(false); // whitespace
    expect(verifyXobinSignature(Buffer.from(VECTOR_BODY), 'sha256=' + VECTOR_SIGNATURE, secret)).toBe(false); // prefix
    expect(verifyXobinSignature(Buffer.from(VECTOR_BODY), 'a'.repeat(64), secret)).toBe(false); // hex-like
    expect(verifyXobinSignature(Buffer.from(VECTOR_BODY), ['x'], secret)).toBe(false); // not a string
  });

  it('compares case-sensitively', () => {
    expect(verifyXobinSignature(Buffer.from(VECTOR_BODY), VECTOR_SIGNATURE.toLowerCase(), secret)).toBe(false);
  });
});

describe('POST /webhooks/xobin', () => {
  const body = JSON.stringify(applicantPayload);

  it('returns 200 for a valid tracks.applicant.completed webhook', async () => {
    const res = await send(body, { event: 'tracks.applicant.completed' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('verifies the known-answer vector end to end', async () => {
    const res = await send(VECTOR_BODY, { signature: VECTOR_SIGNATURE });
    expect(res.status).toBe(200);
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies whose whitespace and non-ASCII bytes would not survive re-serialization', async () => {
    const raw = '{ "event": "tracks.applicant.completed",  "applicant": { "name": "Zoë Ångström" } }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await send(body.replace('Backend', 'Frontend'), { signature: sign(body) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const res = await send(body, { signature: sign(body, 'wrong_secret') });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await send(body, { signature: 'not-a-signature!' });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature header is missing', async () => {
    const res = await send(body, { signature: null });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not a JSON object', async () => {
    expect((await send('not json')).status).toBe(400);
    expect((await send('[]')).status).toBe(400);
  });

  it('falls back to the x-xobin-event header when the body has no event field', async () => {
    const { event, ...rest } = applicantPayload;
    const res = await send(JSON.stringify(rest), { event: 'tracks.applicant.completed' });
    expect(res.status).toBe(200);
  });

  it.each(['assessments.create', 'assessments.updates', 'something.new'])('acknowledges %s', async (event) => {
    const res = await send(JSON.stringify({ event, data: { assessment_id: 12345, status: 'live' } }));
    expect(res.status).toBe(200);
  });

  it('acknowledges workflow payloads without an event field', async () => {
    const res = await send(JSON.stringify({ id: 2196821, assessment_id: 53280, started_at: 1737521866717 }));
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
