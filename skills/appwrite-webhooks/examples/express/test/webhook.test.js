const crypto = require('crypto');
const request = require('supertest');

// Synthetic Appwrite webhook signature key (Appwrite generates a random string), used as UTF-8
const SECRET = 'appwrite_test_signing_key_7f3c9a1e5b2d';
process.env.APPWRITE_WEBHOOK_SECRET = SECRET;
delete process.env.APPWRITE_WEBHOOK_TOLERANCE_SECONDS;

const { app, verifyAppwriteWebhook, parseEvents } = require('../src/index');

// Payloads shaped like Appwrite's User and Row objects
const user = {
  $id: '64f0c1d2e3a4b5c6d7e8',
  $createdAt: '2026-12-15T10:00:00.000+00:00',
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  status: true,
};
const row = { $id: 'row_1', $tableId: 'orders', $databaseId: 'main', total: 42 };

const USER_CREATE_EVENTS = `users.${user.$id}.create,users.*.create,users.${user.$id},users.*`;
const ROW_CREATE_EVENTS = 'tablesdb.main.tables.orders.rows.row_1.create,tablesdb.*.tables.*.rows.*.create';
const DELIVERY_ID = '5d41402abc4b2a76b9719d911017c592'; // Appwrite delivery ids are md5 hex

const nowSeconds = () => String(Math.floor(Date.now() / 1000));

// Appwrite signs "<delivery id>.<timestamp>.<raw body>" with HMAC-SHA256 and sends "sha256=<hex>"
function sign(body, { deliveryId = DELIVERY_ID, timestamp = nowSeconds(), secret = SECRET } = {}) {
  const hex = crypto.createHmac('sha256', secret).update(`${deliveryId}.${timestamp}.${body}`).digest('hex');
  return `sha256=${hex}`;
}

function send(rawBody, options = {}) {
  const timestamp = options.timestamp ?? nowSeconds();
  const deliveryId = options.deliveryId ?? DELIVERY_ID;
  const signature =
    options.signature !== undefined ? options.signature : sign(rawBody, { deliveryId, timestamp });
  const headers = {
    'Content-Type': options.contentType || 'application/json',
    'X-Appwrite-Webhook-Events': options.events ?? USER_CREATE_EVENTS,
    'X-Appwrite-Webhook-Delivery-Id': deliveryId,
    'X-Appwrite-Webhook-Timestamp': timestamp,
    'X-Appwrite-Webhook-Signature-256': signature,
    ...(options.extraHeaders || {}),
  };
  let req = request(app).post('/webhooks/appwrite');
  for (const [name, value] of Object.entries(headers)) {
    if (value !== null) req = req.set(name, value);
  }
  return req.send(rawBody);
}

describe('Appwrite webhook verification', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env.APPWRITE_WEBHOOK_SECRET = SECRET;
    delete process.env.APPWRITE_WEBHOOK_TOLERANCE_SECONDS;
  });

  it('accepts a users.*.create event with a valid signature', async () => {
    const res = await send(JSON.stringify(user));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith(`User created: ${user.$id} (ada@example.com)`);
  });

  it('routes a TablesDB row creation', async () => {
    const res = await send(JSON.stringify(row), { events: ROW_CREATE_EVENTS });
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Row created: row_1 in table orders');
  });

  it('routes a legacy databases.*.collections.*.documents.*.create event', async () => {
    const doc = { $id: 'doc_1', $collectionId: 'orders' };
    const res = await send(JSON.stringify(doc), { events: 'databases.*.collections.*.documents.*.create' });
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Row created: doc_1 in table orders');
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    const raw = '{\n  "$id": "x",   "name": "café ☃"\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type', async () => {
    expect((await send(JSON.stringify(user), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('logs events it does not handle', async () => {
    const res = await send(JSON.stringify({ $id: 't1' }), { events: 'teams.t1.create,teams.*.create' });
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled Appwrite event: teams.t1.create');
  });

  it('rejects a missing signature header with 401', async () => {
    expect((await send(JSON.stringify(user), { signature: null })).status).toBe(401);
  });

  it('rejects missing delivery id or timestamp headers with 401', async () => {
    const raw = JSON.stringify(user);
    expect((await send(raw, { extraHeaders: { 'X-Appwrite-Webhook-Delivery-Id': null } })).status).toBe(401);
    expect((await send(raw, { timestamp: '' })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    const raw = JSON.stringify(user);
    const timestamp = nowSeconds();
    const signature = sign(raw, { timestamp, secret: 'another-key' });
    expect((await send(raw, { timestamp, signature })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const raw = JSON.stringify(user);
    const timestamp = nowSeconds();
    const signature = sign(raw, { timestamp });
    expect((await send(raw.replace('Ada', 'Eve'), { timestamp, signature })).status).toBe(401);
  });

  it('rejects a signature for another delivery id or timestamp', async () => {
    const raw = JSON.stringify(user);
    const timestamp = nowSeconds();
    const signature = sign(raw, { timestamp });
    expect((await send(raw, { timestamp, signature, deliveryId: 'aaaabbbbccccdddd' })).status).toBe(401);
    expect((await send(raw, { timestamp: String(Number(timestamp) - 1), signature })).status).toBe(401);
  });

  it('rejects malformed signatures', async () => {
    const raw = JSON.stringify(user);
    const timestamp = nowSeconds();
    const good = sign(raw, { timestamp });
    const hex = good.slice('sha256='.length);
    const bad = [
      hex, // no prefix
      `sha256=${hex.toUpperCase()}`, // uppercase hex
      `sha256=${hex.slice(0, -1)}`, // too short
      `${good}0`, // trailing junk
      `sha256=${Buffer.from(hex, 'hex').toString('base64')}`, // base64 instead of hex
      '',
    ];
    for (const signature of bad) {
      expect((await send(raw, { timestamp, signature })).status).toBe(401);
    }
  });

  it('only accepts the -256 header, not the legacy SHA-1 signature', async () => {
    const raw = JSON.stringify(user);
    const legacy = crypto.createHmac('sha1', SECRET).update(`https://example.com/webhooks/appwrite${raw}`).digest('base64');
    const res = await send(raw, { signature: null, extraHeaders: { 'X-Appwrite-Webhook-Signature': legacy } });
    expect(res.status).toBe(401);
  });

  it('rejects a timestamp that is not digits only', async () => {
    const raw = JSON.stringify(user);
    for (const timestamp of ['1.7e9', '-1700000000', '0x6553f100', '1700000000 ']) {
      const signature = sign(raw, { timestamp });
      expect((await send(raw, { timestamp, signature })).status).toBe(401);
    }
  });

  it('applies no timestamp window by default, or with APPWRITE_WEBHOOK_TOLERANCE_SECONDS=0', async () => {
    const raw = JSON.stringify(user);
    const timestamp = String(Math.floor(Date.now() / 1000) - 86400);
    const signature = sign(raw, { timestamp });
    expect((await send(raw, { timestamp, signature })).status).toBe(200);
    process.env.APPWRITE_WEBHOOK_TOLERANCE_SECONDS = '0';
    expect((await send(raw, { timestamp, signature })).status).toBe(200);
  });

  it('with APPWRITE_WEBHOOK_TOLERANCE_SECONDS=300, rejects stale or future timestamps', async () => {
    process.env.APPWRITE_WEBHOOK_TOLERANCE_SECONDS = '300';
    const raw = JSON.stringify(user);
    for (const offset of [-301, 301]) {
      const timestamp = String(Math.floor(Date.now() / 1000) + offset);
      expect((await send(raw, { timestamp, signature: sign(raw, { timestamp }) })).status).toBe(401);
    }
    const timestamp = String(Math.floor(Date.now() / 1000) - 240);
    expect((await send(raw, { timestamp, signature: sign(raw, { timestamp }) })).status).toBe(200);
  });

  it('returns 400 for invalid JSON with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
  });

  it('returns 400 when the body is not a JSON object', async () => {
    for (const raw of ['null', '[1]', '42']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('returns 500 when the secret is not configured', async () => {
    delete process.env.APPWRITE_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(user))).status).toBe(500);
  });
});

describe('verifyAppwriteWebhook', () => {
  const body = Buffer.from('{"$id":"1"}');
  const timestamp = '1765792800';
  const now = 1765792800 * 1000;

  it('accepts a valid signature at the signed time', () => {
    const signature = sign(body.toString(), { timestamp });
    expect(verifyAppwriteWebhook({ rawBody: body, deliveryId: DELIVERY_ID, timestamp, signature, secret: SECRET, now })).toEqual({ valid: true });
  });

  it('checks the timestamp only when a tolerance is given', () => {
    const signature = sign(body.toString(), { timestamp });
    const at = (ms, toleranceSeconds) =>
      verifyAppwriteWebhook({ rawBody: body, deliveryId: DELIVERY_ID, timestamp, signature, secret: SECRET, now: ms, toleranceSeconds });
    expect(at(now + 300000, 300)).toEqual({ valid: true });
    expect(at(now + 301000, 300).error).toBe('Timestamp outside the tolerance window');
    expect(at(now + 301000, 0)).toEqual({ valid: true });
    expect(at(now + 86400000, undefined)).toEqual({ valid: true });
  });

  it('rejects non-string headers without throwing', () => {
    const result = verifyAppwriteWebhook({ rawBody: body, deliveryId: DELIVERY_ID, timestamp, signature: ['a'], secret: SECRET, now });
    expect(result.valid).toBe(false);
    expect(verifyAppwriteWebhook({ rawBody: body, deliveryId: 'a.b', timestamp, signature: sign('x'), secret: SECRET, now }).valid).toBe(false);
  });
});

describe('parseEvents', () => {
  it('splits the comma-separated header', () => {
    expect(parseEvents('users.1.create,users.*.create')).toEqual(['users.1.create', 'users.*.create']);
    expect(parseEvents(undefined)).toEqual([]);
  });
});
