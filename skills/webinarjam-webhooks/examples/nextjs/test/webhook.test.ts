import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/webinarjam/route';
import { verifyWebinarJamRequest } from '../lib/verify-webinarjam';

const SECRET = 'Bearer wj_test_3f9a1c7e5b2d4086';

beforeAll(() => {
  process.env.WEBINARJAM_WEBHOOK_SECRET = SECRET;
  delete process.env.WEBINARJAM_WEBHOOK_HEADER; // default: Authorization
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  process.env.WEBINARJAM_WEBHOOK_SECRET = SECRET;
});

// Test input only: WebinarJam publishes no example body or field names.
const testBody = JSON.stringify({ test: true });

function makeRequest(
  headers: Record<string, string> = {},
  body: string = testBody,
  contentType = 'application/json',
  query = ''
): NextRequest {
  return new NextRequest(`http://localhost:3000/webhooks/webinarjam${query}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType, ...headers },
    body,
  });
}

describe('WebinarJam webhook route', () => {
  it('accepts the whole Authorization header value', async () => {
    const res = await POST(makeRequest({ Authorization: SECRET }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('rejects a missing header', async () => {
    expect((await POST(makeRequest())).status).toBe(401);
  });

  it('rejects a wrong token', async () => {
    expect((await POST(makeRequest({ Authorization: 'Bearer nope' }))).status).toBe(401);
  });

  it('rejects the token without the "Bearer " prefix (whole value is compared)', async () => {
    const res = await POST(makeRequest({ Authorization: SECRET.replace('Bearer ', '') }));
    expect(res.status).toBe(401);
  });

  it('rejects a longer value without throwing', async () => {
    expect((await POST(makeRequest({ Authorization: SECRET + 'x' }))).status).toBe(401);
  });

  it('accepts any content type, including a body that is not JSON', async () => {
    expect((await POST(makeRequest({ Authorization: SECRET }, testBody, 'text/plain'))).status).toBe(200);
    expect((await POST(makeRequest({ Authorization: SECRET }, 'not json'))).status).toBe(200);
    const form = makeRequest({ Authorization: SECRET }, 'a=1&b=2', 'application/x-www-form-urlencoded');
    expect((await POST(form)).status).toBe(200);
  });

  it.each(['registered', 'attended-live', 'attended-replay', 'purchased', 'missed', 'left-early', 'other'])(
    'routes the %s trigger parameter',
    async (trigger) => {
      const res = await POST(makeRequest({ Authorization: SECRET }, testBody, 'application/json', `?trigger=${trigger}`));
      expect(res.status).toBe(200);
    }
  );

  it('returns 500 when no secret is configured', async () => {
    delete process.env.WEBINARJAM_WEBHOOK_SECRET;
    expect((await POST(makeRequest({ Authorization: SECRET }))).status).toBe(500);
  });
});

describe('verifyWebinarJamRequest', () => {
  it('reads a custom header name, case-insensitively', () => {
    const config = { WEBINARJAM_WEBHOOK_HEADER: 'X-Webinar-Key', WEBINARJAM_WEBHOOK_SECRET: 'abc123' };
    expect(verifyWebinarJamRequest(new Headers({ 'x-webinar-key': 'abc123' }), config)).toBe(true);
    expect(verifyWebinarJamRequest(new Headers({ 'x-webinar-key': 'abc124' }), config)).toBe(false);
    expect(verifyWebinarJamRequest(new Headers({ authorization: 'abc123' }), config)).toBe(false);
  });

  it('never matches when the secret is unset', () => {
    expect(verifyWebinarJamRequest(new Headers({ authorization: '' }), {})).toBe(false);
    expect(verifyWebinarJamRequest(new Headers(), { WEBINARJAM_WEBHOOK_SECRET: '' })).toBe(false);
  });
});
