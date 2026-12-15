import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// Greenhouse Secret keys are free-form strings you type when creating the web hook
const secret = 'test_greenhouse_secret_key';
process.env.GREENHOUSE_WEBHOOK_SECRET = secret;

import { POST } from '../app/webhooks/greenhouse/route';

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
const body = JSON.stringify(stageChangePayload);

/** "sha256 " + hex(HMAC-SHA256(secret, rawBody)) */
function sign(rawBody: string, key = secret): string {
  return 'sha256 ' + crypto.createHmac('sha256', key).update(Buffer.from(rawBody)).digest('hex');
}

function makeRequest(
  rawBody: string,
  opts: { signature?: string | null; contentType?: string } = {}
): NextRequest {
  const headers: Record<string, string> = {
    'content-type': opts.contentType ?? 'application/json',
    'greenhouse-event-id': 'a1b2c3d4-0000-4000-8000-000000000000',
  };
  const signature = opts.signature === undefined ? sign(rawBody) : opts.signature;
  if (signature !== null) headers['signature'] = signature;
  return new NextRequest('http://localhost:3000/webhooks/greenhouse', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('POST /webhooks/greenhouse', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await POST(makeRequest(body, { contentType: 'text/plain' }));
    expect(res.status).toBe(200);
  });

  it('accepts uppercase hex (same digest bytes)', async () => {
    const sig = 'sha256 ' + sign(body).slice(7).toUpperCase();
    const res = await POST(makeRequest(body, { signature: sig }));
    expect(res.status).toBe(200);
  });

  it('verifies escaped Unicode and whitespace exactly as sent', async () => {
    // Greenhouse escapes HTML as <...; re-serializing would change these bytes
    const raw = '{"action":"job_post_updated",  "payload":{"id":123,"title":"Désigner","content":"\\u003cp\\u003ehello\\u003c/p\\u003e"}}';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await POST(makeRequest(body.replace('Assessment', 'Offer'), { signature: sign(body) }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const res = await POST(makeRequest(body, { signature: sign(body, 'wrong_secret') }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the Signature header is missing or empty', async () => {
    expect((await POST(makeRequest(body, { signature: null }))).status).toBe(401);
    expect((await POST(makeRequest(body, { signature: '' }))).status).toBe(401);
  });

  it.each([
    ['no prefix', (s: string) => s.slice(7)],
    ['wrong separator', (s: string) => 'sha256=' + s.slice(7)],
    ['two spaces', (s: string) => 'sha256  ' + s.slice(7)],
    ['prefix case', (s: string) => 'SHA256 ' + s.slice(7)],
    ['other algorithm', (s: string) => 'sha1 ' + s.slice(7)],
    ['short', (s: string) => s.slice(0, -1)],
    ['long', (s: string) => s + '0'],
    ['non-hex', (s: string) => s.slice(0, -1) + 'g'],
    ['list', (s: string) => `${s}, ${s}`],
  ])('returns 401 for a malformed signature (%s)', async (_name, mutate) => {
    const res = await POST(makeRequest(body, { signature: mutate(sign(body)) }));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
  });

  it.each([
    'new_candidate_application', 'candidate_stage_change', 'hire_candidate',
    'reject_candidate', 'offer_created', 'interview_scheduled', 'job_created', 'ping',
  ])('acknowledges %s with 200', async (action) => {
    const res = await POST(makeRequest(JSON.stringify({ ...stageChangePayload, action })));
    expect(res.status).toBe(200);
  });

  it('handles hire_candidate with an offer', async () => {
    const hire = JSON.stringify({
      action: 'hire_candidate',
      payload: {
        application: {
          id: 46194062,
          status: 'hired',
          candidate: { id: 35897443, first_name: 'Johnny', last_name: 'Smith' },
          offer: { id: 2345, starts_at: '2017-12-31' },
        },
      },
    });
    const res = await POST(makeRequest(hire));
    expect(res.status).toBe(200);
  });
});
