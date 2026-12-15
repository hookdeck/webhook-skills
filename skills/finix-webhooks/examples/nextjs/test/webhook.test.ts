import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/finix/route';
import { verifyFinixSignature, parseFinixSignature } from '../lib/finix';

// Finix signing keys are 64 hex characters, used as UTF-8 text (never hex-decoded). Synthetic value.
const KEY = '5e2b8c4f1a7d3e9b6c0f2a8d4e1b7c3f9a6d2e8b5c1f7a3d9e6b2c8f4a1d7e3b';

// Based on the transfer event in Finix's "Integrating into Webhooks" FAQ
const transferCreated = {
  id: 'event_7eAz5GUWUGa9sGcToi1Xk4',
  type: 'created',
  entity: 'transfer',
  occurred_at: '2023-01-05T21:58:48.022174',
  _embedded: {
    transfers: [{ id: 'TR3CpnVVxM1iapJgxdyb5Hsz', type: 'DEBIT', state: 'SUCCEEDED', amount: 662154, currency: 'USD' }],
  },
};

const now = () => Math.floor(Date.now() / 1000);

// Finix signs "<timestamp>:<raw body>" and sends "timestamp=<ts>, sig=<hex>"
function hmacHex(body: string, timestamp: number, key = KEY) {
  return crypto.createHmac('sha256', key).update(`${timestamp}:${body}`).digest('hex');
}
function sign(body: string, timestamp = now(), key = KEY) {
  return `timestamp=${timestamp}, sig=${hmacHex(body, timestamp, key)}`;
}

interface Options {
  signature?: string | null;
  contentType?: string;
}

function send(body: string, { signature = sign(body), contentType = 'application/json' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (signature !== null) headers['finix-signature'] = signature;
  return POST(new NextRequest('http://localhost:3000/webhooks/finix', { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.FINIX_WEBHOOK_SECRET = KEY;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.FINIX_WEBHOOK_SECRET = KEY;
  delete process.env.FINIX_WEBHOOK_TOLERANCE_SECONDS;
});

describe('Finix webhook route', () => {
  it('accepts a transfer.created event with a valid signature', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(JSON.stringify(transferCreated));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith('transfer.created: transfer TR3CpnVVxM1iapJgxdyb5Hsz for 662154 USD is SUCCEEDED');
  });

  it('logs and accepts events it does not handle', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const event = { id: 'event_x', entity: 'settlement', type: 'accruing_started', _embedded: {} };
    expect((await send(JSON.stringify(event))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Unhandled Finix event: settlement.accruing_started');
  });

  it('verifies the exact bytes received and accepts any content type', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = '{\n  "id" : "event_1",\n  "type" : "created",\n  "entity" : "application_profile",\n  "_embedded" : { }\n}';
    expect((await send(raw)).status).toBe(200);
    expect((await send(raw, { contentType: 'text/plain' })).status).toBe(200);
  });

  it('accepts header variants and any matching signature', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = JSON.stringify(transferCreated);
    const ts = now();
    const hex = hmacHex(raw, ts);
    expect((await send(raw, { signature: `timestamp=${ts},sig=${hex}` })).status).toBe(200);
    expect((await send(raw, { signature: `timestamp=${ts}, sig=${hex.toUpperCase()}` })).status).toBe(200);
    const other = hmacHex(raw, ts, 'previous-signing-key');
    expect((await send(raw, { signature: `timestamp=${ts}, sig=${other}, sig=${hex}` })).status).toBe(200);
  });

  it('rejects a missing or empty signature on a non-empty body with 401', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(transferCreated);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { signature: '' })).status).toBe(401);
  });

  it('rejects a wrong key, a hex-decoded key, a tampered body and a tampered timestamp', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(transferCreated);
    const ts = now();
    const decoded = crypto.createHmac('sha256', Buffer.from(KEY, 'hex')).update(`${ts}:${raw}`).digest('hex');
    expect((await send(raw, { signature: sign(raw, ts, 'another-key') })).status).toBe(401);
    expect((await send(raw, { signature: `timestamp=${ts}, sig=${decoded}` })).status).toBe(401);
    expect((await send(raw.replace('SUCCEEDED', 'FAILED'), { signature: sign(raw, ts) })).status).toBe(401);
    expect((await send(raw, { signature: `timestamp=${ts - 1}, sig=${hmacHex(raw, ts)}` })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(transferCreated);
    const ts = now();
    const hex = hmacHex(raw, ts);
    const malformed = [
      hex,
      `sig=${hex}`,
      `timestamp=${ts}`,
      `timestamp=${ts}; sig=${hex}`,
      `timestamp=t${ts}, sig=${hex}`,
      `timestamp=${ts}, timestamp=${ts}, sig=${hex}`,
      `timestamp=${ts}, sig=${hex}, v1=${hex}`,
      `timestamp=${ts}, sig=${hex.slice(0, -1)}`,
      `timestamp=${ts}, sig=${Buffer.from(hex, 'hex').toString('base64')}`,
    ];
    for (const signature of malformed) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('applies no timestamp window by default, or with FINIX_WEBHOOK_TOLERANCE_SECONDS=0', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = JSON.stringify(transferCreated);
    expect((await send(raw, { signature: sign(raw, now() - 86400) })).status).toBe(200);
    process.env.FINIX_WEBHOOK_TOLERANCE_SECONDS = '0';
    expect((await send(raw, { signature: sign(raw, now() - 86400) })).status).toBe(200);
  });

  it('with FINIX_WEBHOOK_TOLERANCE_SECONDS=300, rejects stale or future timestamps', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    process.env.FINIX_WEBHOOK_TOLERANCE_SECONDS = '300';
    const raw = JSON.stringify(transferCreated);
    expect((await send(raw, { signature: sign(raw, now() - 301) })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, now() + 301) })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, now() - 240) })).status).toBe(200);
  });

  it('acknowledges the empty validation request Finix sends when a webhook is created', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await send('', { signature: null })).status).toBe(200);
    expect((await send('', { signature: sign('') })).status).toBe(200);
    expect((await send('', { signature: sign('', now(), 'another-key') })).status).toBe(401);
  });

  it('returns 400 for invalid JSON or a body without entity and type', async () => {
    for (const raw of ['not json', 'null', '[1,2]', '{"type":"created"}', '{"entity":"transfer"}']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const weird = { entity: 'transfer', type: 'created', _embedded: { transfers: ['x', 1] } };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
  });

  it('returns 500 when the signing key is not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.FINIX_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(transferCreated))).status).toBe(500);
  });
});

describe('verifyFinixSignature', () => {
  // Key and timestamp from Finix's documented example. The signature printed in the docs does not
  // reproduce from the documented inputs, so this test signs with the documented algorithm instead.
  const DOCS_KEY = 'a1fc2b789d958e8a9a3517c9c8b129d5c2cecedfc68788345aaf9a5b2a859976';
  const DOCS_TIMESTAMP = 1764948460;
  const DOCS_BODY = '{\n  "id" : "event_7eAz5GUWUGa9sGcToi1Xk3",\n  "type" : "created",\n  "entity" : "application_profile"\n}';

  it('verifies "<timestamp>:<body>" and checks the timestamp only when a tolerance is given', () => {
    const header = sign(DOCS_BODY, DOCS_TIMESTAMP, DOCS_KEY);
    const at = (nowSeconds: number, toleranceSeconds: number) =>
      verifyFinixSignature(Buffer.from(DOCS_BODY), header, DOCS_KEY, { nowSeconds, toleranceSeconds });
    expect(at(DOCS_TIMESTAMP, 300)).toEqual({ valid: true });
    expect(at(DOCS_TIMESTAMP + 301, 300).error).toBe('Timestamp outside the tolerance window');
    expect(at(DOCS_TIMESTAMP + 301, 0)).toEqual({ valid: true });
    expect(verifyFinixSignature(Buffer.from(DOCS_BODY), header, DOCS_KEY)).toEqual({ valid: true });
    expect(verifyFinixSignature(Buffer.from(DOCS_BODY), null, DOCS_KEY).error).toBe('Missing Finix-Signature header');
    expect(parseFinixSignature(`timestamp=1, sig=${'A'.repeat(64)}`)).toEqual({ timestamp: '1', sigs: ['a'.repeat(64)] });
  });
});
