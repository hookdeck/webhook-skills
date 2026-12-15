import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/appwrite/route';
import { verifyAppwriteWebhook, parseEvents } from '../lib/appwrite';

// Synthetic Appwrite webhook signature key (Appwrite generates a random string), used as UTF-8
const SECRET = 'appwrite_test_signing_key_7f3c9a1e5b2d';
const DELIVERY_ID = '5d41402abc4b2a76b9719d911017c592'; // Appwrite delivery ids are md5 hex

// Payloads shaped like Appwrite's User and Row objects
const user = { $id: '64f0c1d2e3a4b5c6d7e8', name: 'Ada Lovelace', email: 'ada@example.com', status: true };
const row = { $id: 'row_1', $tableId: 'orders', $databaseId: 'main', total: 42 };
const USER_CREATE_EVENTS = `users.${user.$id}.create,users.*.create,users.${user.$id},users.*`;
const ROW_CREATE_EVENTS = 'tablesdb.main.tables.orders.rows.row_1.create,tablesdb.*.tables.*.rows.*.create';

const nowSeconds = () => String(Math.floor(Date.now() / 1000));

// Appwrite signs "<delivery id>.<timestamp>.<raw body>" with HMAC-SHA256 and sends "sha256=<hex>"
function sign(body: string, { deliveryId = DELIVERY_ID, timestamp = nowSeconds(), secret = SECRET } = {}) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(`${deliveryId}.${timestamp}.${body}`).digest('hex');
}

interface Options {
  timestamp?: string;
  deliveryId?: string | null;
  signature?: string | null;
  events?: string;
  contentType?: string;
}

function send(body: string, options: Options = {}) {
  const timestamp = options.timestamp ?? nowSeconds();
  const deliveryId = options.deliveryId === undefined ? DELIVERY_ID : options.deliveryId;
  const signature =
    options.signature === undefined ? sign(body, { deliveryId: deliveryId ?? '', timestamp }) : options.signature;
  const headers: Record<string, string> = {
    'content-type': options.contentType ?? 'application/json',
    'x-appwrite-webhook-events': options.events ?? USER_CREATE_EVENTS,
    'x-appwrite-webhook-timestamp': timestamp,
  };
  if (deliveryId !== null) headers['x-appwrite-webhook-delivery-id'] = deliveryId;
  if (signature !== null) headers['x-appwrite-webhook-signature-256'] = signature;
  return POST(new NextRequest('http://localhost:3000/webhooks/appwrite', { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.APPWRITE_WEBHOOK_SECRET = SECRET;
  delete process.env.APPWRITE_WEBHOOK_TOLERANCE_SECONDS;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.APPWRITE_WEBHOOK_SECRET = SECRET;
  delete process.env.APPWRITE_WEBHOOK_TOLERANCE_SECONDS;
});

describe('Appwrite webhook route', () => {
  it('accepts a users.*.create event with a valid signature', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(JSON.stringify(user));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith(`User created: ${user.$id} (ada@example.com)`);
  });

  it('routes TablesDB and legacy document creation events', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(row), { events: ROW_CREATE_EVENTS })).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Row created: row_1 in table orders');
    const doc = JSON.stringify({ $id: 'doc_1', $collectionId: 'orders' });
    expect((await send(doc, { events: 'databases.*.collections.*.documents.*.create' })).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Row created: doc_1 in table orders');
  });

  it('verifies the exact bytes received and accepts any content type', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send('{\n  "$id": "x",   "name": "café ☃"\n}')).status).toBe(200);
    expect((await send(JSON.stringify(user), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects missing headers with 401', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(user);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { deliveryId: null })).status).toBe(401);
    expect((await send(raw, { timestamp: '' })).status).toBe(401);
  });

  it('rejects a wrong secret, a tampered body and a different delivery id', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(user);
    const timestamp = nowSeconds();
    expect((await send(raw, { timestamp, signature: sign(raw, { timestamp, secret: 'another-key' }) })).status).toBe(401);
    const signature = sign(raw, { timestamp });
    expect((await send(raw.replace('Ada', 'Eve'), { timestamp, signature })).status).toBe(401);
    expect((await send(raw, { timestamp, signature, deliveryId: 'aaaabbbbccccdddd' })).status).toBe(401);
  });

  it('rejects malformed signatures', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(user);
    const timestamp = nowSeconds();
    const good = sign(raw, { timestamp });
    const hex = good.slice('sha256='.length);
    for (const signature of [hex, `sha256=${hex.toUpperCase()}`, `sha256=${hex.slice(0, -1)}`, `${good}0`, '']) {
      expect((await send(raw, { timestamp, signature })).status).toBe(401);
    }
  });

  it('rejects a timestamp that is not digits only', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(user);
    for (const timestamp of ['1.7e9', '-1700000000', '0x6553f100']) {
      expect((await send(raw, { timestamp, signature: sign(raw, { timestamp }) })).status).toBe(401);
    }
  });

  it('applies no timestamp window by default, or with APPWRITE_WEBHOOK_TOLERANCE_SECONDS=0', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = JSON.stringify(user);
    const timestamp = String(Math.floor(Date.now() / 1000) - 86400);
    const signature = sign(raw, { timestamp });
    expect((await send(raw, { timestamp, signature })).status).toBe(200);
    process.env.APPWRITE_WEBHOOK_TOLERANCE_SECONDS = '0';
    expect((await send(raw, { timestamp, signature })).status).toBe(200);
  });

  it('with APPWRITE_WEBHOOK_TOLERANCE_SECONDS=300, rejects stale or future timestamps', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    process.env.APPWRITE_WEBHOOK_TOLERANCE_SECONDS = '300';
    const raw = JSON.stringify(user);
    for (const offset of [-301, 301]) {
      const timestamp = String(Math.floor(Date.now() / 1000) + offset);
      expect((await send(raw, { timestamp, signature: sign(raw, { timestamp }) })).status).toBe(401);
    }
    const timestamp = String(Math.floor(Date.now() / 1000) - 240);
    expect((await send(raw, { timestamp, signature: sign(raw, { timestamp }) })).status).toBe(200);
  });

  it('returns 400 for invalid JSON or a non-object body with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
    expect((await send('[1]')).status).toBe(400);
  });

  it('returns 500 when the secret is not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.APPWRITE_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(user))).status).toBe(500);
  });
});

describe('verifyAppwriteWebhook', () => {
  it('accepts a valid signature at the signed time and rejects bad input', () => {
    const rawBody = Buffer.from('{"$id":"1"}');
    const timestamp = '1765792800';
    const now = 1765792800 * 1000;
    const signature = sign(rawBody.toString(), { timestamp });
    expect(verifyAppwriteWebhook({ rawBody, deliveryId: DELIVERY_ID, timestamp, signature, secret: SECRET, now })).toEqual({ valid: true });
    expect(verifyAppwriteWebhook({ rawBody, deliveryId: DELIVERY_ID, timestamp, signature: null, secret: SECRET, now }).valid).toBe(false);
    expect(verifyAppwriteWebhook({ rawBody, deliveryId: 'a.b', timestamp, signature, secret: SECRET, now }).valid).toBe(false);
  });

  it('checks the timestamp only when a tolerance is given', () => {
    const rawBody = Buffer.from('{"$id":"1"}');
    const timestamp = '1765792800';
    const now = 1765792800 * 1000;
    const signature = sign(rawBody.toString(), { timestamp });
    const at = (ms: number, toleranceSeconds?: number) =>
      verifyAppwriteWebhook({ rawBody, deliveryId: DELIVERY_ID, timestamp, signature, secret: SECRET, now: ms, toleranceSeconds });
    expect(at(now + 300000, 300)).toEqual({ valid: true });
    expect(at(now + 301000, 300).error).toBe('Timestamp outside the tolerance window');
    expect(at(now + 301000, 0)).toEqual({ valid: true });
    expect(at(now + 86400000)).toEqual({ valid: true });
  });

  it('parses the events header', () => {
    expect(parseEvents('users.1.create,users.*.create')).toEqual(['users.1.create', 'users.*.create']);
    expect(parseEvents(null)).toEqual([]);
  });
});
