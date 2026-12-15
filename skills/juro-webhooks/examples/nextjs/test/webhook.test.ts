import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// Juro's secret key is whatever you enter on the webhook; it is used as UTF-8, not decoded.
const secret = 'test_juro_secret_key';
process.env.JURO_WEBHOOK_SECRET = secret;

import { POST, verifyJuroSignature } from '../app/webhooks/juro/route';

// Based on Juro's documented example contract event body
const signedPayload = {
  event: {
    type: 'contract.signed',
    by: { email: 'user@juro.com', name: 'Name Surname', side: 'internal' },
  },
  contract: {
    id: '5de92ae0bb0bf42c5ce2fe7c',
    name: 'Infinity industries',
    status: 'signed',
    template: { id: '5de9227402e24204247757c4', name: 'Infinity template' },
  },
};
const body = JSON.stringify(signedPayload);

/** "sha256 " + hex(HMAC-SHA256(secret, rawBody)), as Juro documents */
function sign(rawBody: string | Buffer, key = secret): string {
  return 'sha256 ' + crypto.createHmac('sha256', key).update(rawBody).digest('hex');
}

function makeRequest(rawBody: string, opts: { signature?: string | null } = {}): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const signature = opts.signature === undefined ? sign(rawBody) : opts.signature;
  if (signature !== null) headers['signature'] = signature;
  return new NextRequest('http://localhost:3000/webhooks/juro', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('verifyJuroSignature', () => {
  const raw = Buffer.from(body);

  it('accepts a valid signature', () => {
    expect(verifyJuroSignature(raw, sign(raw), secret)).toBe(true);
  });

  it('rejects another secret or a tampered body', () => {
    expect(verifyJuroSignature(raw, sign(raw, 'wrong_secret'), secret)).toBe(false);
    expect(verifyJuroSignature(Buffer.from('{}'), sign(raw), secret)).toBe(false);
  });

  it('rejects missing values', () => {
    expect(verifyJuroSignature(raw, null, secret)).toBe(false);
    expect(verifyJuroSignature(raw, '', secret)).toBe(false);
    expect(verifyJuroSignature(raw, sign(raw), undefined)).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(raw);
    const hex = sig.slice(7);
    expect(verifyJuroSignature(raw, hex, secret)).toBe(false);
    expect(verifyJuroSignature(raw, 'sha256=' + hex, secret)).toBe(false);
    expect(verifyJuroSignature(raw, sig.slice(0, -1), secret)).toBe(false);
    expect(verifyJuroSignature(raw, sig + '0', secret)).toBe(false);
    expect(verifyJuroSignature(raw, sig.slice(0, -1) + 'g', secret)).toBe(false);
    expect(verifyJuroSignature(raw, 'sha256 ' + 'é'.repeat(64), secret)).toBe(false);
    expect(verifyJuroSignature(raw, 'sha256 ' + hex.toUpperCase(), secret)).toBe(false);
  });
});

describe('POST /webhooks/juro', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "event": { "type": "contract.created" },  "contract": { "id": "5de92ae0bb0bf42c5ce2fe7c", "name": "Société Générale" } }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await POST(makeRequest(body.replace('Infinity', 'Infinitx'), { signature: sign(body) }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const res = await POST(makeRequest(body, { signature: sign(body, 'wrong_secret') }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await POST(makeRequest(body, { signature: 'sha256=not-hex' }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature header is missing', async () => {
    const res = await POST(makeRequest(body, { signature: null }));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
  });

  it.each([
    'contract.created', 'contract.signed', 'contract.approval_requested',
    'contract.approval_process_finished', 'contract.commented', 'something.new',
  ])('acknowledges %s', async (type) => {
    const res = await POST(makeRequest(JSON.stringify({ ...signedPayload, event: { type } })));
    expect(res.status).toBe(200);
  });
});
