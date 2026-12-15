import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/powens/route';
import { verifyPowensSignature, signedPathFromUrl } from '../lib/powens';

// Synthetic hmac_signature auth provider secret_key, and the webhook URL registered in the Powens console
const SECRET = 'powens_test_hmac_secret_3b7e1f9a2c4d6e8f';
const WEBHOOK_URL = 'https://example.com/webhooks/powens';
const SIGNED_PATH = '/webhooks/powens';
const DATE = '2022-06-27T11:08:52.577831Z';

// CONNECTION_SYNCED / ACCOUNTS_FETCHED shape: { user, connection } plus id_webhook_data
const connectionSynced = {
  user: { id: 42 },
  connection: { id: 1337, id_user: 42, id_connector: 59, accounts: [{ id: 7, id_connection: 1337, balance: 1234.56 }] },
  id_webhook_data: 987654,
};

// Powens signs: base64(HMAC-SHA256(secret, "POST." + path + "." + date + "." + body))
function sign(body: string, { path = SIGNED_PATH, date = DATE, secret = SECRET, method = 'POST' } = {}) {
  return crypto.createHmac('sha256', secret).update(`${method}.${path}.${date}.${body}`).digest('base64');
}

interface Options {
  signature?: string | null;
  date?: string | null;
  contentType?: string;
}

function send(body: string, { signature = sign(body), date = DATE, contentType = 'application/json' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (date !== null) headers['bi-signature-date'] = date;
  if (signature !== null) headers['bi-signature'] = signature;
  // Verification uses the path of POWENS_WEBHOOK_URL, whatever path the request arrives on
  return POST(new NextRequest('http://localhost:3000/webhooks/powens', { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.POWENS_WEBHOOK_SECRET = SECRET;
  process.env.POWENS_WEBHOOK_URL = WEBHOOK_URL;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.POWENS_WEBHOOK_SECRET = SECRET;
  process.env.POWENS_WEBHOOK_URL = WEBHOOK_URL;
});

describe('Powens webhook route', () => {
  it('accepts a CONNECTION_SYNCED payload with a valid signature', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(JSON.stringify(connectionSynced));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith('Connection 1337 of user 42: 1 account(s) (CONNECTION_SYNCED / ACCOUNTS_FETCHED)');
  });

  it('verifies the exact bytes received and accepts any content type', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send('{"id": 1, "state": "done",\n "name": "Société Générale ☃"}')).status).toBe(200);
    expect((await send(JSON.stringify(connectionSynced), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('uses the path of POWENS_WEBHOOK_URL, not the request path', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.POWENS_WEBHOOK_URL = 'https://hkdk.events/abc123xyz';
    const raw = JSON.stringify(connectionSynced);
    expect((await send(raw, { signature: sign(raw, { path: '/abc123xyz' }) })).status).toBe(200);
    expect((await send(raw)).status).toBe(401);
  });

  it('rejects missing headers, a wrong secret and a tampered body with 401', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(connectionSynced);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { date: null })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, { secret: 'another-secret' }) })).status).toBe(401);
    expect((await send(raw.replace('1234.56', '9234.56'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects a signature for another date, method or path', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(connectionSynced);
    expect((await send(raw, { date: '2022-06-27T11:08:52.577832Z' })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, { method: 'GET' }) })).status).toBe(401);
    for (const path of ['/webhooks/powens/', WEBHOOK_URL, '/webhooks/powens?tenant=1']) {
      expect((await send(raw, { signature: sign(raw, { path }) })).status).toBe(401);
    }
  });

  it('rejects malformed signatures and dates', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(connectionSynced);
    const good = sign(raw);
    for (const signature of [good.slice(0, -1), `${good}x`, `sha256=${good}`, good.replace(/=$/, ''), '']) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
    for (const date of ['1656328132', 'Mon, 27 Jun 2022 11:08:52 GMT']) {
      expect((await send(raw, { date, signature: sign(raw, { date }) })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON or a non-object body with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
    expect((await send('[1,2]')).status).toBe(400);
  });

  it('returns 500 when the secret or webhook URL is not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.POWENS_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(connectionSynced))).status).toBe(500);
    process.env.POWENS_WEBHOOK_SECRET = SECRET;
    process.env.POWENS_WEBHOOK_URL = 'not a url';
    expect((await send(JSON.stringify(connectionSynced))).status).toBe(500);
  });
});

describe('helpers', () => {
  it('reproduces the shape of the example in the Powens docs', () => {
    const rawBody = Buffer.from('{"id": 1, "state": "done"}');
    const signature = crypto
      .createHmac('sha256', SECRET)
      .update('POST./v1/webhook-listener.2022-06-27T11:08:52.577831Z.{"id": 1, "state": "done"}')
      .digest('base64');
    const args = { rawBody, date: DATE, path: '/v1/webhook-listener', secret: SECRET };
    expect(verifyPowensSignature({ ...args, signature })).toEqual({ valid: true });
    expect(verifyPowensSignature({ ...args, signature: null }).valid).toBe(false);
    expect(signedPathFromUrl('https://example.com/v1/webhook-listener?x=1')).toBe('/v1/webhook-listener');
    expect(signedPathFromUrl(undefined)).toBeNull();
  });
});
