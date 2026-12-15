import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// Patreon webhook secrets are opaque strings, used as UTF-8 bytes.
const secret = 'test_webhook_secret';
process.env.PATREON_WEBHOOK_SECRET = secret;

import { POST } from '../app/webhooks/patreon/route';
import { verifyPatreonSignature } from '../lib/verify-patreon-signature';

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
const body = JSON.stringify(memberPayload);

/** hex(HMAC-MD5(secret, rawBody)) */
function sign(rawBody: string, key = secret): string {
  return crypto.createHmac('md5', key).update(Buffer.from(rawBody)).digest('hex');
}

function makeRequest(
  rawBody: string,
  opts: { event?: string | null; signature?: string | null; contentType?: string } = {}
): NextRequest {
  const event = opts.event === undefined ? 'members:pledge:create' : opts.event;
  const signature = opts.signature === undefined ? sign(rawBody) : opts.signature;
  const headers: Record<string, string> = { 'content-type': opts.contentType ?? 'application/json' };
  if (signature !== null) headers['x-patreon-signature'] = signature;
  if (event !== null) headers['x-patreon-event'] = event;
  return new NextRequest('http://localhost:3000/webhooks/patreon', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('verifyPatreonSignature', () => {
  const raw = Buffer.from(body);

  it('matches a fixed known-answer vector (HMAC-MD5, computed independently with openssl)', () => {
    // printf '%s' "$BODY" | openssl dgst -md5 -hmac hereisaverycomplexsecret
    const vectorBody = Buffer.from('{"data":{"id":"d485d5ac-6c82-42c6-9c08-c50cf01b73d7","type":"member"}}');
    const vectorSig = '35035a444b69c1b1a1cfff4b392a740a';
    expect(verifyPatreonSignature(vectorBody, vectorSig, 'hereisaverycomplexsecret')).toBe(true);
    expect(verifyPatreonSignature(vectorBody, vectorSig, 'wrong')).toBe(false);
  });

  it('accepts a valid signature, in either hex case', () => {
    expect(verifyPatreonSignature(raw, sign(body), secret)).toBe(true);
    expect(verifyPatreonSignature(raw, sign(body).toUpperCase(), secret)).toBe(true);
  });

  it('rejects another secret, a tampered body, or a SHA-256 signature', () => {
    expect(verifyPatreonSignature(raw, sign(body, 'other'), secret)).toBe(false);
    expect(verifyPatreonSignature(Buffer.from('{}'), sign(body), secret)).toBe(false);
    const sha256 = crypto.createHmac('sha256', secret).update(raw).digest('hex');
    expect(verifyPatreonSignature(raw, sha256, secret)).toBe(false);
  });

  it('rejects missing values', () => {
    expect(verifyPatreonSignature(raw, null, secret)).toBe(false);
    expect(verifyPatreonSignature(raw, '', secret)).toBe(false);
    expect(verifyPatreonSignature(raw, sign(body), undefined)).toBe(false);
    expect(verifyPatreonSignature(raw, sign(body), '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body);
    expect(verifyPatreonSignature(raw, sig.slice(0, -1), secret)).toBe(false);
    expect(verifyPatreonSignature(raw, sig + '0', secret)).toBe(false);
    expect(verifyPatreonSignature(raw, sig.slice(0, 31) + 'g', secret)).toBe(false);
    expect(verifyPatreonSignature(raw, 'md5=' + sig, secret)).toBe(false);
    expect(verifyPatreonSignature(raw, `${sig},${sig}`, secret)).toBe(false);
  });
});

describe('POST /webhooks/patreon', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await POST(makeRequest(body, { contentType: 'text/plain' }));
    expect(res.status).toBe(200);
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "data": { "type": "member",  "id": "abc", "attributes": { "full_name": "Zoë Ünïcode" } }, "included": [] }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await POST(makeRequest(body.replace('500', '50000'), { signature: sign(body) }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const res = await POST(makeRequest(body, { signature: sign(body, 'wrong_secret') }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await POST(makeRequest(body, { signature: 'not-hex' }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature header is missing', async () => {
    const res = await POST(makeRequest(body, { signature: null }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the secret is not configured', async () => {
    delete process.env.PATREON_WEBHOOK_SECRET;
    try {
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(401);
    } finally {
      process.env.PATREON_WEBHOOK_SECRET = secret;
    }
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
  });

  it('acknowledges a valid webhook without an event header', async () => {
    const res = await POST(makeRequest(body, { event: null }));
    expect(res.status).toBe(200);
  });

  it.each([
    'members:create', 'members:update', 'members:delete',
    'members:pledge:create', 'members:pledge:update', 'members:pledge:delete',
    'posts:publish', 'posts:update', 'posts:delete', 'something:new',
  ])('acknowledges %s', async (event) => {
    const res = await POST(makeRequest(body, { event }));
    expect(res.status).toBe(200);
  });

  it('handles a post payload', async () => {
    const post = JSON.stringify({
      data: { type: 'post', id: '1', attributes: { title: 'Hello', url: '/posts/hello-1' } },
    });
    const res = await POST(makeRequest(post, { event: 'posts:publish' }));
    expect(res.status).toBe(200);
  });
});
