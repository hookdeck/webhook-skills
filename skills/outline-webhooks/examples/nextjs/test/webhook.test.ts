import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// Outline generates secrets as 'ol_whs_' + 32 random characters; the whole
// string (prefix included) is the HMAC key.
const SECRET = 'ol_whs_abcdefghijklmnopqrstuvwxyz012345';
process.env.OUTLINE_WEBHOOK_SECRET = SECRET;
delete process.env.OUTLINE_WEBHOOK_TOLERANCE_SECONDS;

import { POST, verifyOutlineSignature } from '../app/webhooks/outline/route';

// Shape of Outline's presentWebhook() envelope
const delivery = {
  id: '5f2b6a4e-0d55-4c43-9a0b-3c8f0f1f6a11',
  actorId: '0a9c8f3e-6c1d-4b2e-8f4a-1b2c3d4e5f60',
  webhookSubscriptionId: '7d3e2c1b-9a8f-4e5d-b6c7-0f1e2d3c4b5a',
  createdAt: '2026-12-15T12:00:00.000Z',
  event: 'documents.publish',
  payload: {
    id: 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e',
    model: {
      id: 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e',
      title: 'Onboarding guide',
      url: '/doc/onboarding-guide-AbC123xyZ9',
    },
  },
};
const body = JSON.stringify(delivery);

/**
 * Mirrors Outline's WebhookSubscription.signature() (server/models/WebhookSubscription.ts):
 * createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex') -> `t=${ts},s=${sig}`
 */
function outlineSignature(payload: string, ts: number = Date.now(), secret: string = SECRET): string {
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex');
  return `t=${ts},s=${sig}`;
}

function makeRequest(rawBody: string, header?: string | null): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const value = header === undefined ? outlineSignature(rawBody) : header;
  if (value !== null) headers['outline-signature'] = value;
  return new NextRequest('http://localhost:3000/webhooks/outline', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('verifyOutlineSignature', () => {
  const raw = Buffer.from(body);
  const ts = 1765800000000;

  it("accepts a signature produced by Outline's algorithm", () => {
    expect(verifyOutlineSignature(raw, outlineSignature(body, ts), SECRET)).toEqual({ valid: true });
  });

  it('matches a fixed regression vector', () => {
    // Computed with Outline's algorithm for this payload, timestamp and secret
    // (not a vendor-published vector).
    const header = 't=1765800000000,s=fc5f0fcc5cdac8d89738df789b912a2ec6246f3c6f437b3f5b82bf24473e8ad6';
    expect(verifyOutlineSignature(raw, header, SECRET).valid).toBe(true);
  });

  it('rejects a tampered body, another secret or a changed timestamp', () => {
    const header = outlineSignature(body, ts);
    expect(verifyOutlineSignature(Buffer.from(body.replace('Onboarding', 'Offboarding')), header, SECRET).error).toBe('Invalid signature');
    expect(verifyOutlineSignature(raw, outlineSignature(body, ts, 'ol_whs_other'), SECRET).error).toBe('Invalid signature');
    expect(verifyOutlineSignature(raw, header.replace(`t=${ts}`, `t=${ts + 1}`), SECRET).error).toBe('Invalid signature');
    expect(verifyOutlineSignature(raw, outlineSignature(body, ts, SECRET.slice(7)), SECRET).valid).toBe(false);
  });

  it('rejects a missing header or secret', () => {
    expect(verifyOutlineSignature(raw, null, SECRET).error).toBe('Missing Outline-Signature header');
    expect(verifyOutlineSignature(raw, '', SECRET).error).toBe('Missing Outline-Signature header');
    expect(verifyOutlineSignature(raw, outlineSignature(body, ts), undefined).error).toBe('Webhook secret not configured');
  });

  it('rejects malformed headers without throwing', () => {
    const header = outlineSignature(body, ts);
    const sig = header.split(',s=')[1];
    for (const value of [
      sig,
      `s=${sig},t=${ts}`,
      `t=${ts}, s=${sig}`,
      `t=${ts},s=${sig.slice(0, -1)}`,
      `t=${ts},s=${sig}00`,
      `t=${ts},s=${sig.slice(0, -1)}g`,
      `t=abc,s=${sig}`,
      `t=${ts},v1=${sig}`,
      `${header},${header}`,
    ]) {
      expect(verifyOutlineSignature(raw, value, SECRET)).toEqual({ valid: false, error: 'Malformed Outline-Signature header' });
    }
  });

  it('ignores the timestamp unless a tolerance is set', () => {
    expect(verifyOutlineSignature(raw, outlineSignature(body, 1000), SECRET).valid).toBe(true);
    const now = ts;
    expect(verifyOutlineSignature(raw, outlineSignature(body, now - 299000), SECRET, 300, now).valid).toBe(true);
    expect(verifyOutlineSignature(raw, outlineSignature(body, now - 301000), SECRET, 300, now).error).toBe('Timestamp outside tolerance');
  });
});

describe('POST /webhooks/outline', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "id": "d1",  "event": "documents.update", "payload": { "id": "x", "model": { "title": "Café ☕" } } }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await POST(makeRequest(body, outlineSignature(body, 1700000000000)));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await POST(makeRequest(body.replace('Onboarding', 'Offboarding'), outlineSignature(body)));
    expect(res.status).toBe(401);
  });

  it('returns 401 for the wrong secret', async () => {
    const res = await POST(makeRequest(body, outlineSignature(body, Date.now(), 'ol_whs_wrong')));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed header', async () => {
    const res = await POST(makeRequest(body, 'not-a-signature'));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the header is missing (webhook saved without a secret)', async () => {
    const res = await POST(makeRequest(body, null));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
  });

  it('returns 500 when the secret is not configured', async () => {
    delete process.env.OUTLINE_WEBHOOK_SECRET;
    try {
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(500);
    } finally {
      process.env.OUTLINE_WEBHOOK_SECRET = SECRET;
    }
  });

  it.each([
    'documents.create', 'documents.publish', 'documents.update', 'documents.delete',
    'collections.create', 'comments.create', 'users.create', 'something.new',
  ])('acknowledges %s', async (event) => {
    const res = await POST(makeRequest(JSON.stringify({ ...delivery, event })));
    expect(res.status).toBe(200);
  });

  it('handles a null model', async () => {
    const res = await POST(makeRequest(JSON.stringify({ ...delivery, event: 'documents.delete', payload: { id: 'gone', model: null } })));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.OUTLINE_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.OUTLINE_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const res = await POST(makeRequest(body, outlineSignature(body, Date.now() - 3600 * 1000)));
      expect(res.status).toBe(401);
    });
  });
});
