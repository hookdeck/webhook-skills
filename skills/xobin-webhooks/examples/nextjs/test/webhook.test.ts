import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// The secret is the custom webhook secret (or the company API key), used as UTF-8
const secret = 'company-wide-signing-secret';
process.env.XOBIN_WEBHOOK_SECRET = secret;

import { POST, verifyXobinSignature } from '../app/webhooks/xobin/route';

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
const body = JSON.stringify(applicantPayload);

/** base64url(HMAC-SHA256(secret, rawBody)), unpadded */
function sign(rawBody: string, key = secret): string {
  return crypto.createHmac('sha256', key).update(Buffer.from(rawBody)).digest('base64url');
}

function makeRequest(
  rawBody: string,
  opts: { signature?: string | null; event?: string } = {}
): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-company-id': '123' };
  const signature = opts.signature === undefined ? sign(rawBody) : opts.signature;
  if (signature !== null) headers['x-xobin-signature'] = signature;
  if (opts.event) headers['x-xobin-event'] = opts.event;
  return new NextRequest('http://localhost:3000/webhooks/xobin', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('verifyXobinSignature', () => {
  const raw = Buffer.from(body);
  const vector = Buffer.from(VECTOR_BODY);

  it('matches the known-answer vector', () => {
    expect(sign(VECTOR_BODY)).toBe(VECTOR_SIGNATURE);
    expect(verifyXobinSignature(vector, VECTOR_SIGNATURE, secret)).toBe(true);
  });

  it('accepts a valid signature', () => {
    expect(verifyXobinSignature(raw, sign(body), secret)).toBe(true);
  });

  it('rejects another secret or a tampered body', () => {
    expect(verifyXobinSignature(raw, sign(body, 'wrong_secret'), secret)).toBe(false);
    expect(verifyXobinSignature(Buffer.from(body.replace('123', '999')), sign(body), secret)).toBe(false);
  });

  it('rejects missing values', () => {
    expect(verifyXobinSignature(raw, null, secret)).toBe(false);
    expect(verifyXobinSignature(raw, '', secret)).toBe(false);
    expect(verifyXobinSignature(raw, sign(body), undefined)).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const standard = VECTOR_SIGNATURE.replace(/-/g, '+').replace(/_/g, '/') + '=';
    expect(verifyXobinSignature(vector, standard, secret)).toBe(false); // padded, +/
    expect(verifyXobinSignature(vector, VECTOR_SIGNATURE + '=', secret)).toBe(false);
    expect(verifyXobinSignature(vector, VECTOR_SIGNATURE.slice(0, -1), secret)).toBe(false);
    expect(verifyXobinSignature(vector, ' ' + VECTOR_SIGNATURE, secret)).toBe(false);
    expect(verifyXobinSignature(vector, 'sha256=' + VECTOR_SIGNATURE, secret)).toBe(false);
    expect(verifyXobinSignature(vector, 'a'.repeat(64), secret)).toBe(false);
    expect(verifyXobinSignature(vector, VECTOR_SIGNATURE.toLowerCase(), secret)).toBe(false);
  });
});

describe('POST /webhooks/xobin', () => {
  it('returns 200 for a valid tracks.applicant.completed webhook', async () => {
    const res = await POST(makeRequest(body, { event: 'tracks.applicant.completed' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('verifies the known-answer vector end to end', async () => {
    const res = await POST(makeRequest(VECTOR_BODY, { signature: VECTOR_SIGNATURE }));
    expect(res.status).toBe(200);
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "event": "tracks.applicant.completed",  "applicant": { "name": "Zoë Ångström" } }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await POST(makeRequest(body.replace('Backend', 'Frontend'), { signature: sign(body) }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const res = await POST(makeRequest(body, { signature: sign(body, 'wrong_secret') }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await POST(makeRequest(body, { signature: 'not-a-signature!' }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature header is missing', async () => {
    const res = await POST(makeRequest(body, { signature: null }));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not a JSON object', async () => {
    expect((await POST(makeRequest('not json'))).status).toBe(400);
    expect((await POST(makeRequest('[]'))).status).toBe(400);
  });

  it('falls back to the x-xobin-event header when the body has no event field', async () => {
    const { event, ...rest } = applicantPayload;
    const res = await POST(makeRequest(JSON.stringify(rest), { event: 'tracks.applicant.completed' }));
    expect(res.status).toBe(200);
  });

  it.each(['assessments.create', 'assessments.updates', 'something.new'])('acknowledges %s', async (event) => {
    const res = await POST(makeRequest(JSON.stringify({ event, data: { assessment_id: 12345, status: 'live' } })));
    expect(res.status).toBe(200);
  });

  it('acknowledges workflow payloads without an event field', async () => {
    const res = await POST(makeRequest(JSON.stringify({ id: 2196821, assessment_id: 53280, started_at: 1737521866717 })));
    expect(res.status).toBe(200);
  });
});
