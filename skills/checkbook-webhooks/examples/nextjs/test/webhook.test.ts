import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/checkbook/route';
import { verifyCheckbookSignature, parseSignatureHeader } from '../lib/checkbook';

// Synthetic webhook key in the same shape as Checkbook's (letters and numbers, used as UTF-8 text)
const KEY = 'a7c3e91f0b2d4c6e8f1a3b5c7d9e0f2a4';

// Published example from Checkbook's webhook docs
const DOCS_KEY = '335b5728e25b582e88995fce207bff380';
const DOCS_BODY = '{ "id": "de7ef9b5ed7945368cd9d5c84c13d86b" }';
const DOCS_NONCE = '1243549809';
const DOCS_SIGNATURE = 'ee23a8e152384caa501647cf550c9b7c3e74162af2811863d1c5f62f67b93bb2';

// Payloads from Checkbook's "Supported Events" docs
const payment = {
  status: 'IN_PROCESS',
  id: '8b0ececd521c425db52cddf8d6930d54',
  type: 'CHECK',
  deposit_option: 'ACH',
  event_ts: '2026-08-24T23:21:24.608',
};
const invoice = { status: 'PAID', id: '438fd2d78d7b4b579d6d0968633768f3', type: 'INVOICE' };

// Checkbook signs the raw body followed by the nonce: hex(HMAC-SHA256(key, body + nonce))
function sign(body: string, nonce: string, key = KEY) {
  return crypto.createHmac('sha256', key).update(body + nonce).digest('hex');
}

function header(body: string, nonce = '1765811234', key = KEY) {
  return `nonce=${nonce},signature=${sign(body, nonce, key)}`;
}

interface Options {
  signature?: string | null;
  contentType?: string;
}

function send(body: string, { signature = header(body), contentType = 'application/json' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (signature !== null) headers['signature'] = signature;
  return POST(new NextRequest('http://localhost:3000/webhooks/checkbook', { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.CHECKBOOK_WEBHOOK_KEY = KEY;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.CHECKBOOK_WEBHOOK_KEY = KEY;
});

describe('Checkbook published example', () => {
  it('reproduces the documented signature', () => {
    const hex = sign(DOCS_BODY, DOCS_NONCE, DOCS_KEY);
    expect(hex.startsWith('ee23a8e1')).toBe(true);
    expect(hex.endsWith('bb2')).toBe(true);
    expect(hex).toBe(DOCS_SIGNATURE);
  });

  it('verifies the documented request', () => {
    const docsHeader = `nonce=${DOCS_NONCE},signature=${DOCS_SIGNATURE}`;
    expect(verifyCheckbookSignature(Buffer.from(DOCS_BODY), docsHeader, DOCS_KEY).valid).toBe(true);
    expect(verifyCheckbookSignature(Buffer.from(DOCS_BODY), docsHeader, KEY).valid).toBe(false);
  });

  it('accepts the documented request end to end', async () => {
    process.env.CHECKBOOK_WEBHOOK_KEY = DOCS_KEY;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(DOCS_BODY, { signature: `nonce=${DOCS_NONCE},signature=${DOCS_SIGNATURE}` });
    expect(res.status).toBe(200);
    expect(log).toHaveBeenCalledWith('Unhandled Checkbook webhook type: (none)');
  });
});

describe('Checkbook webhook route', () => {
  it('accepts a payment (CHECK) status update', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(JSON.stringify(payment));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith('Payment 8b0ececd521c425db52cddf8d6930d54 is IN_PROCESS via ACH');
  });

  it('accepts an INVOICE webhook', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(invoice))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Invoice 438fd2d78d7b4b579d6d0968633768f3 is PAID');
  });

  it('accepts optional whitespace after the comma', async () => {
    const raw = JSON.stringify(payment);
    const signature = sign(raw, '42');
    expect((await send(raw, { signature: `nonce=42, signature=${signature}` })).status).toBe(200);
    expect((await send(raw, { signature: `nonce=42,\tsignature=${signature}` })).status).toBe(200);
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    const raw = '{\n  "id": "abc",\n  "type":   "USER", "status": "VERIFIED", "note": "café ☃"\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type', async () => {
    expect((await send(JSON.stringify(invoice), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects a missing or empty signature header with 401', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(payment);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { signature: '' })).status).toBe(401);
  });

  it('rejects a wrong key, a tampered body and a different nonce', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(payment);
    expect((await send(raw, { signature: header(raw, '7', 'another-key') })).status).toBe(401);
    expect((await send(raw.replace('IN_PROCESS', 'PAID'), { signature: header(raw, '7') })).status).toBe(401);
    expect((await send(raw, { signature: `nonce=8,signature=${sign(raw, '7')}` })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(payment);
    const hex = sign(raw, '7');
    const malformed = [
      hex,
      `signature=${hex}`,
      `signature=${hex},nonce=7`,
      `nonce=7;signature=${hex}`,
      `nonce=,signature=${hex}`,
      `nonce=7,signature=${hex.toUpperCase()}`,
      `nonce=7,signature=${hex.slice(0, -1)}`,
      `nonce=7,signature=${hex}0`,
      `nonce=7,signature=${Buffer.from(hex, 'hex').toString('base64')}`,
    ];
    for (const signature of malformed) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON or a non-object body with a valid signature', async () => {
    for (const raw of ['not json', 'null', '[1,2]', '42', '"text"']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const weird = JSON.stringify({ id: { nested: true }, status: ['PAID'], type: 'PREFUND_ACCOUNT', amount: '5' });
    expect((await send(weird)).status).toBe(200);
  });

  it('returns 500 when the webhook key is not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.CHECKBOOK_WEBHOOK_KEY;
    expect((await send(JSON.stringify(payment))).status).toBe(500);
  });
});

describe('verifyCheckbookSignature', () => {
  it('reports why verification failed', () => {
    const body = Buffer.from('{}');
    expect(verifyCheckbookSignature(body, null, KEY)).toEqual({ valid: false, error: 'Missing signature header' });
    expect(verifyCheckbookSignature(body, 'nonce=1', KEY).error).toBe('Malformed signature header');
    expect(verifyCheckbookSignature(body, `nonce=1,signature=${'0'.repeat(64)}`, KEY).error).toBe('Signature mismatch');
    expect(parseSignatureHeader(`nonce=a b,signature=${'0'.repeat(64)}`)).toBeNull();
  });
});
