import crypto from 'crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';
import { POST, verifyVapiSignature } from '../app/webhooks/vapi/route';

const SECRET = 'test_vapi_hmac_secret';

beforeAll(() => {
  process.env.VAPI_WEBHOOK_SECRET = SECRET;
});

// Build a Vapi delivery body. The event type is NESTED at message.type.
function message(type: string, extra: Record<string, unknown> = {}) {
  return { message: { type, call: { id: 'call_123' }, timestamp: 1712345678000, ...extra } };
}

// Sign like a Vapi HMAC credential on its defaults: hex HMAC-SHA256 of `{x-timestamp}.{body}`.
function sign(rawBody: string, timestamp: string, secret = SECRET): string {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

function makeRequest(body: unknown, secret: string | null = SECRET): NextRequest {
  const rawBody = JSON.stringify(body);
  const timestamp = String(Date.now());
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-timestamp': timestamp,
  };
  if (secret !== null) headers['x-signature'] = sign(rawBody, timestamp, secret);
  return new NextRequest('http://localhost:3000/webhooks/vapi', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('verifyVapiSignature', () => {
  const rawBody = JSON.stringify(message('status-update', { status: 'ended' }));
  const timestamp = '1712345678123';

  it('accepts the default {timestamp}.{body} signature', () => {
    const headers = new Headers({ 'x-timestamp': timestamp, 'x-signature': sign(rawBody, timestamp) });
    expect(verifyVapiSignature(rawBody, headers, SECRET)).toBe(true);
  });

  it('accepts a {body} signature when the credential uses that format', () => {
    const signature = crypto.createHmac('sha256', SECRET).update(rawBody).digest('hex');
    const headers = new Headers({ 'x-signature': signature });
    expect(verifyVapiSignature(rawBody, headers, SECRET, { payloadFormat: '{body}' })).toBe(true);
  });

  it('rejects a tampered body', () => {
    const headers = new Headers({ 'x-timestamp': timestamp, 'x-signature': sign(rawBody, timestamp) });
    expect(verifyVapiSignature(rawBody.replace('ended', 'queued'), headers, SECRET)).toBe(false);
  });

  it('rejects a missing x-timestamp on the default format', () => {
    const headers = new Headers({ 'x-signature': sign(rawBody, timestamp) });
    expect(verifyVapiSignature(rawBody, headers, SECRET)).toBe(false);
  });

  it('rejects the wrong secret', () => {
    const headers = new Headers({
      'x-timestamp': timestamp,
      'x-signature': sign(rawBody, timestamp, 'nope'),
    });
    expect(verifyVapiSignature(rawBody, headers, SECRET)).toBe(false);
  });
});

describe('POST /webhooks/vapi: verification', () => {
  it('returns 401 with no signature', async () => {
    const res = await POST(makeRequest(message('status-update'), null));
    expect(res.status).toBe(401);
  });

  it('returns 401 with a signature from the wrong secret', async () => {
    const res = await POST(makeRequest(message('status-update'), 'wrong_secret'));
    expect(res.status).toBe(401);
  });
});

describe('POST /webhooks/vapi: informational types', () => {
  it('acknowledges status-update with 200', async () => {
    const res = await POST(makeRequest(message('status-update', { status: 'in-progress' })));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('acknowledges an unknown type with 200', async () => {
    const res = await POST(makeRequest(message('some-future-message')));
    expect(res.status).toBe(200);
  });
});

describe('POST /webhooks/vapi: request/response types', () => {
  it('answers assistant-request with an assistantId body', async () => {
    const res = await POST(makeRequest(message('assistant-request')));
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty('assistantId');
  });

  it('answers tool-calls with one result per toolCall', async () => {
    const body = message('tool-calls', {
      toolCallList: [
        { id: 'tc_1', type: 'function', function: { name: 'get_weather', arguments: {} } },
        { id: 'tc_2', type: 'function', function: { name: 'get_time', arguments: {} } },
      ],
    });
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.results).toHaveLength(2);
    expect(json.results[0]).toMatchObject({ name: 'get_weather', toolCallId: 'tc_1' });
  });

  it('answers transfer-destination-request with a destination', async () => {
    const res = await POST(makeRequest(message('transfer-destination-request')));
    expect(res.status).toBe(200);
    expect((await res.json()).destination).toBeDefined();
  });

  it('answers knowledge-base-request with a documents array', async () => {
    const res = await POST(makeRequest(message('knowledge-base-request')));
    expect(res.status).toBe(200);
    expect(Array.isArray((await res.json()).documents)).toBe(true);
  });

  it('answers handoff-destination-request with an assistant destination', async () => {
    const res = await POST(makeRequest(message('handoff-destination-request')));
    expect(res.status).toBe(200);
    expect((await res.json()).destination).toMatchObject({ type: 'assistant' });
  });
});
