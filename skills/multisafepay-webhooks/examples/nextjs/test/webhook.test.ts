import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/multisafepay/route';
import { parseAuthHeader, verifyMultiSafepaySignature } from '../lib/multisafepay';

// Synthetic website API key (MultiSafepay API keys are 40-character strings)
const API_KEY = 'f0e1d2c3b4a5968778695a4b3c2d1e0f12345678';
const TIMESTAMP = '1641218884';

// Payload trimmed from the POST notification example in MultiSafepay's webhook docs
const completed = {
  amount: 1000,
  amount_refunded: 0,
  created: '2022-01-03T15:08:02',
  currency: 'EUR',
  description: 'product description',
  financial_status: 'completed',
  order_id: 'my-order-id',
  payment_details: { type: 'IDEAL' },
  status: 'completed',
  transaction_id: '123456789',
};

// Auth = base64("<timestamp>:" + hex(HMAC-SHA512(API key, "<timestamp>:<raw body>")))
function hexOf(body: string | Buffer, { key = API_KEY, timestamp = TIMESTAMP } = {}) {
  return crypto.createHmac('sha512', key).update(`${timestamp}:`).update(body).digest('hex');
}
function sign(body: string | Buffer, options: { key?: string; timestamp?: string } = {}) {
  const timestamp = options.timestamp ?? TIMESTAMP;
  return Buffer.from(`${timestamp}:${hexOf(body, options)}`).toString('base64');
}
const b64 = (value: string) => Buffer.from(value).toString('base64');

interface Options {
  auth?: string | null;
  contentType?: string;
}

function send(body: string, { auth = sign(body), contentType = 'application/json' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (auth !== null) headers.auth = auth;
  const url = `http://localhost:3000/webhooks/multisafepay?transactionid=my-order-id&timestamp=${TIMESTAMP}`;
  return POST(new NextRequest(url, { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.MULTISAFEPAY_API_KEY = API_KEY;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.MULTISAFEPAY_API_KEY = API_KEY;
  delete process.env.MULTISAFEPAY_MAX_AGE_SECONDS;
});

describe('MultiSafepay notification route', () => {
  it('acknowledges a completed notification with a body of OK', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(JSON.stringify(completed));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('OK');
    expect(res.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(log).toHaveBeenCalledWith('completed: order my-order-id 1000 EUR');
  });

  it('handles initialized and declined statuses', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await (await send(JSON.stringify({ ...completed, status: 'initialized' }))).text()).toBe('OK');
    expect(log).toHaveBeenCalledWith('initialized: order my-order-id 1000 EUR (waiting for the final status)');
    expect(await (await send(JSON.stringify({ ...completed, status: 'declined' }))).text()).toBe('OK');
    expect(log).toHaveBeenCalledWith('declined: order my-order-id 1000 EUR (not paid)');
  });

  it('decodes the Auth header example from the docs', () => {
    const documented =
      'MTY0MTIxODg4NDowNmNiZjIyNmU3Yzg3M2VmZjk2OTIxZDdmZGUzOTk4ZWI2YmUwZGU3OTE1ZWUxYzFiNTE0OTUxMWZjYTgyZTI2YmIwYWIyZTZkMGUwYWQ5OTdjYmFiMTUxZTRiYTU2MTU0MThkOGUxMjUyODMwMTcyNjE0M2VkMTE0NjI4N2Y5Mw==';
    expect(parseAuthHeader(documented)).toEqual({
      valid: true,
      timestamp: '1641218884',
      signature:
        '06cbf226e7c873eff96921d7fde3998eb6be0de7915ee1c1b5149511fca82e26bb0ab2e6d0e0ad997cbab151e4ba5615418d8e12528301726143ed1146287f93',
    });
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    // MultiSafepay's own example payload has a space after one comma: keep the bytes as they are
    const raw = '{"order_id":"my-order-id", "status":"completed","description":"Café ☃"}';
    expect(await (await send(raw)).text()).toBe('OK');
  });

  it('accepts any content type', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await (await send(JSON.stringify(completed), { contentType: 'text/plain' })).text()).toBe('OK');
  });

  it('logs and acknowledges statuses it does not handle', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await (await send(JSON.stringify({ ...completed, status: 'shipped' }))).text()).toBe('OK');
    expect(log).toHaveBeenCalledWith('Unhandled MultiSafepay status: shipped (order my-order-id 1000 EUR)');
  });

  it('rejects a missing Auth header with 401 (GET notifications are unsigned)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await send(JSON.stringify(completed), { auth: null });
    expect(res.status).toBe(401);
    expect(await res.text()).not.toMatch(/OK/);
  });

  it('rejects a signature made with the wrong API key', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(completed);
    expect((await send(raw, { auth: sign(raw, { key: 'another-api-key' }) })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(completed);
    expect((await send(raw.replace('1000', '1'), { auth: sign(raw) })).status).toBe(401);
  });

  it('rejects a changed timestamp: it is part of the signed content', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(completed);
    expect((await send(raw, { auth: b64(`1641218885:${hexOf(raw)}`) })).status).toBe(401);
  });

  it('rejects malformed Auth headers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(completed);
    const hex = hexOf(raw);
    const good = sign(raw);
    const bad = [
      '',
      `${TIMESTAMP}:${hex}`,
      good.replace(/=+$/, ''),
      `${good}AAAA`,
      `${good.slice(0, 4)}*${good.slice(5)}`,
      `-${good.slice(1)}`,
      b64(`${TIMESTAMP}:${hex.toUpperCase()}`),
      b64(`${TIMESTAMP}:${hex.slice(0, -1)}`),
      b64(`${TIMESTAMP}:${hex}0`),
      b64(`${TIMESTAMP}:${crypto.createHmac('sha256', API_KEY).update(`${TIMESTAMP}:${raw}`).digest('hex')}`),
      b64(`${hex}:${TIMESTAMP}`),
      b64(`${TIMESTAMP}::${hex}`),
      b64(`-1:${hex}`),
      b64(`12a:${hex}`),
      b64(`:${hex}`),
      b64(`${TIMESTAMP} :${hex}`),
      b64(`${TIMESTAMP}:${hex}\n`),
      `Bearer ${good}`,
    ];
    for (const auth of bad) {
      expect((await send(raw, { auth })).status).toBe(401);
    }
  });

  it('rejects old timestamps when MULTISAFEPAY_MAX_AGE_SECONDS is set', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    process.env.MULTISAFEPAY_MAX_AGE_SECONDS = '600';
    const raw = JSON.stringify(completed);
    expect((await send(raw)).status).toBe(401);
    const fresh = String(Math.floor(Date.now() / 1000));
    expect(await (await send(raw, { auth: sign(raw, { timestamp: fresh }) })).text()).toBe('OK');
  });

  it('returns 400 for invalid JSON with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
  });

  it('returns 400 when the body is not a JSON object', async () => {
    for (const raw of ['null', '[1,2]', '42', '"text"']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const weird = [{ status: 7, order_id: {} }, { status: 'completed', amount: [], currency: null }, {}];
    for (const body of weird) {
      expect(await (await send(JSON.stringify(body))).text()).toBe('OK');
    }
  });

  it('returns 500 when the API key is not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.MULTISAFEPAY_API_KEY;
    expect((await send(JSON.stringify(completed))).status).toBe(500);
  });
});

describe('verifyMultiSafepaySignature', () => {
  it('applies the optional max age to the signed timestamp', () => {
    const body = Buffer.from('{"status":"completed"}');
    const auth = sign(body, { timestamp: '1000' });
    expect(verifyMultiSafepaySignature(body, auth, API_KEY)).toEqual({ valid: true });
    expect(verifyMultiSafepaySignature(body, auth, API_KEY, { maxAgeSeconds: 600, now: 1_500_000 }).valid).toBe(true);
    expect(verifyMultiSafepaySignature(body, auth, API_KEY, { maxAgeSeconds: 600, now: 1_601_000 })).toEqual({
      valid: false,
      error: 'Timestamp too old',
    });
    expect(verifyMultiSafepaySignature(body, null, API_KEY).valid).toBe(false);
  });
});
