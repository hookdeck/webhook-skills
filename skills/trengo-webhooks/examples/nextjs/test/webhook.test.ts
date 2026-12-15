import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/trengo/route';
import { parseBody, verifyTrengoSignature } from '../lib/trengo';

// Synthetic signing secret (Trengo's own sample uses 'my-secret'); used as UTF-8 text
const SECRET = 'trengo-test-signing-secret';
const FORM = 'application/x-www-form-urlencoded';

// Form bodies with the fields listed in Trengo's "Event payload" docs
const inbound = new URLSearchParams({
  message_id: '901',
  ticket_id: '4521',
  contact_id: '77',
  message: 'Hi, where is my order?',
  contact_name: 'Jane Doe',
  channel_id: '12',
}).toString();
const ticketClosed = new URLSearchParams({ ticket_id: '4521' }).toString();

const now = () => Math.floor(Date.now() / 1000);

// Trengo signs "<timestamp>.<raw body>" and sends "<timestamp>;<hex>"
function sign(body: string, timestamp = now(), secret = SECRET) {
  return `${timestamp};${crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

interface Options {
  type?: string | null;
  signature?: string | null;
  contentType?: string;
}

function send(body: string, { type = 'INBOUND', signature = sign(body), contentType = FORM }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (signature !== null) headers['trengo-signature'] = signature;
  const url = `http://localhost:3000/webhooks/trengo${type ? `?type=${type}` : ''}`;
  return POST(new NextRequest(url, { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.TRENGO_SIGNING_SECRET = SECRET;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.TRENGO_SIGNING_SECRET = SECRET;
});

describe('Trengo webhook route', () => {
  it('accepts a form-encoded INBOUND webhook with a valid signature', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(inbound);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith('INBOUND message 901 on ticket 4521 (channel 12)');
  });

  it('accepts a TICKET_CLOSED webhook', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(ticketClosed, { type: 'TICKET_CLOSED' })).status).toBe(200);
    expect(log).toHaveBeenCalledWith('TICKET_CLOSED: ticket 4521');
  });

  it('accepts a JSON body and a form body with a charset parameter', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const json = JSON.stringify({ ticket_id: 4521, status: 'OPEN' });
    expect((await send(json, { type: 'TICKET_REOPENED', contentType: 'application/json' })).status).toBe(200);
    expect(log).toHaveBeenCalledWith('TICKET_REOPENED: ticket 4521 is OPEN');
    expect((await send(inbound, { contentType: `${FORM}; charset=UTF-8` })).status).toBe(200);
  });

  it('keeps nested form fields flat', () => {
    const fields = parseBody(Buffer.from('referral%5Bsource_type%5D=ad&ticket_id=1'), FORM);
    expect(fields).toEqual({ 'referral[source_type]': 'ad', ticket_id: '1' });
  });

  it('reads the type from the body for WHATSAPP_* webhooks and tolerates an unknown type', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = new URLSearchParams({ type: 'WHATSAPP_MESSAGE_READ', message_id: '5', ticket_id: '6' }).toString();
    expect((await send(raw, { type: null })).status).toBe(200);
    expect(log).toHaveBeenCalledWith('WHATSAPP_MESSAGE_READ: message 5 on ticket 6');
    expect((await send(ticketClosed, { type: null })).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Unhandled Trengo webhook type: (unknown)');
  });

  it('rejects a missing or empty signature with 401', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await send(inbound, { signature: null })).status).toBe(401);
    expect((await send(inbound, { signature: '' })).status).toBe(401);
  });

  it('rejects a wrong secret, a tampered body and a tampered timestamp', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const good = sign(inbound);
    const [ts, hex] = good.split(';');
    expect((await send(inbound, { signature: sign(inbound, now(), 'another-secret') })).status).toBe(401);
    expect((await send(inbound.replace('4521', '9999'), { signature: good })).status).toBe(401);
    expect((await send(inbound, { signature: `${Number(ts) + 1};${hex}` })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const [ts, hex] = sign(inbound).split(';');
    const malformed = [
      hex,
      ts,
      `${ts}.${hex}`,
      `${ts},${hex}`,
      `t=${ts};${hex}`,
      `${ts};${hex.toUpperCase()}`,
      `${ts};${hex.slice(0, -1)}`,
      `${ts};${hex};${hex}`,
    ];
    for (const signature of malformed) {
      expect((await send(inbound, { signature })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON or an unparseable content type', async () => {
    expect((await send('not json', { contentType: 'application/json' })).status).toBe(400);
    expect((await send('[1,2]', { contentType: 'application/json' })).status).toBe(400);
    expect((await send(inbound, { contentType: 'text/plain' })).status).toBe(400);
  });

  it('returns 500 when the signing secret is not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.TRENGO_SIGNING_SECRET;
    expect((await send(inbound)).status).toBe(500);
  });
});

describe('verifyTrengoSignature', () => {
  it('reports why verification failed', () => {
    const body = Buffer.from(ticketClosed);
    expect(verifyTrengoSignature(body, sign(ticketClosed), SECRET)).toEqual({ valid: true });
    expect(verifyTrengoSignature(body, null, SECRET).error).toBe('Missing Trengo-Signature header');
    expect(verifyTrengoSignature(body, '1;abc', SECRET).error).toBe('Malformed Trengo-Signature header');
    expect(verifyTrengoSignature(body, `1;${'0'.repeat(64)}`, SECRET).error).toBe('Signature mismatch');
  });
});
