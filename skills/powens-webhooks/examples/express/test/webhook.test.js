const crypto = require('crypto');
const zlib = require('zlib');
const request = require('supertest');

// Synthetic hmac_signature auth provider secret_key, and the webhook URL registered in the Powens console
const SECRET = 'powens_test_hmac_secret_3b7e1f9a2c4d6e8f';
const WEBHOOK_URL = 'https://example.com/webhooks/powens';
const SIGNED_PATH = '/webhooks/powens';
process.env.POWENS_WEBHOOK_SECRET = SECRET;
process.env.POWENS_WEBHOOK_URL = WEBHOOK_URL;

const { app, verifyPowensSignature, signedPathFromUrl } = require('../src/index');

// CONNECTION_SYNCED / ACCOUNTS_FETCHED shape: { user, connection } plus id_webhook_data
const connectionSynced = {
  user: { id: 42, signin: '2026-12-15 10:00:00' },
  connection: {
    id: 1337,
    id_user: 42,
    id_connector: 59,
    state: null,
    last_update: '2026-12-15 10:00:05',
    accounts: [{ id: 7, id_connection: 1337, original_name: 'Compte courant', balance: 1234.56 }],
  },
  id_webhook_data: 987654,
};
const accountSynced = { id: 7, id_connection: 1337, id_user: 42, original_name: 'Compte courant', balance: 1234.56, transactions: [], id_webhook_data: 987655 };

const DATE = '2022-06-27T11:08:52.577831Z';

// Powens signs: base64(HMAC-SHA256(secret, "POST." + path + "." + date + "." + body))
function sign(body, { path = SIGNED_PATH, date = DATE, secret = SECRET, method = 'POST' } = {}) {
  return crypto.createHmac('sha256', secret).update(`${method}.${path}.${date}.${body}`).digest('base64');
}

function send(rawBody, { signature = sign(rawBody), date = DATE, contentType = 'application/json' } = {}) {
  let req = request(app).post('/webhooks/powens').set('Content-Type', contentType);
  if (date !== null) req = req.set('BI-Signature-Date', date);
  if (signature !== null) req = req.set('BI-Signature', signature);
  return req.send(rawBody);
}

describe('Powens webhook verification', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env.POWENS_WEBHOOK_SECRET = SECRET;
    process.env.POWENS_WEBHOOK_URL = WEBHOOK_URL;
  });

  it('accepts a CONNECTION_SYNCED payload with a valid signature', async () => {
    const res = await send(JSON.stringify(connectionSynced));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith('Powens webhook data 987654');
    expect(logSpy).toHaveBeenCalledWith('Connection 1337 of user 42: 1 account(s) (CONNECTION_SYNCED / ACCOUNTS_FETCHED)');
  });

  it('accepts an ACCOUNT_SYNCED payload', async () => {
    expect((await send(JSON.stringify(accountSynced))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Bank account 7 of connection 1337 (ACCOUNT_* event)');
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    const raw = '{"id": 1, "state": "done",\n "name": "Société Générale ☃"}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type', async () => {
    expect((await send(JSON.stringify(accountSynced), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('does not inflate a gzipped body: it verifies the bytes as received or refuses them', async () => {
    const raw = JSON.stringify(accountSynced);
    const res = await request(app)
      .post('/webhooks/powens')
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'gzip')
      .set('BI-Signature-Date', DATE)
      .set('BI-Signature', sign(raw))
      .send(zlib.gzipSync(raw));
    expect(res.status).toBe(415);
    expect(logSpy).not.toHaveBeenCalledWith('Powens webhook data 987655');
  });

  it('signs only the path of POWENS_WEBHOOK_URL, without the query string', async () => {
    process.env.POWENS_WEBHOOK_URL = 'https://example.com/webhooks/powens?tenant=1';
    expect((await send(JSON.stringify(accountSynced))).status).toBe(200);
  });

  it('accepts dates with an offset or without fractional seconds', async () => {
    const raw = JSON.stringify(accountSynced);
    for (const date of ['2022-06-27T11:08:52Z', '2022-06-27T11:08:52.577831+00:00']) {
      expect((await send(raw, { date, signature: sign(raw, { date }) })).status).toBe(200);
    }
  });

  it('rejects a missing signature or date header with 401', async () => {
    const raw = JSON.stringify(connectionSynced);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { date: null })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    const raw = JSON.stringify(connectionSynced);
    expect((await send(raw, { signature: sign(raw, { secret: 'another-secret' }) })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const raw = JSON.stringify(connectionSynced);
    expect((await send(raw.replace('1234.56', '9234.56'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects a signature for another date, method or path', async () => {
    const raw = JSON.stringify(connectionSynced);
    expect((await send(raw, { date: '2022-06-27T11:08:52.577832Z' })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, { method: 'GET' }) })).status).toBe(401);
    for (const path of ['/webhooks/powens/', '/', WEBHOOK_URL, '/webhooks/powens?tenant=1']) {
      expect((await send(raw, { signature: sign(raw, { path }) })).status).toBe(401);
    }
  });

  it('rejects malformed signatures', async () => {
    const raw = JSON.stringify(connectionSynced);
    const good = sign(raw);
    const hex = crypto.createHmac('sha256', SECRET).update(`POST.${SIGNED_PATH}.${DATE}.${raw}`).digest('hex');
    for (const signature of [hex, good.slice(0, -1), `${good}x`, `sha256=${good}`, good.replace(/=$/, ''), '']) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('rejects a malformed BI-Signature-Date', async () => {
    const raw = JSON.stringify(connectionSynced);
    for (const date of ['1656328132', 'Mon, 27 Jun 2022 11:08:52 GMT', '2022-06-27T11:08:52.577831Z.extra']) {
      expect((await send(raw, { date, signature: sign(raw, { date }) })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON or a non-object body with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
    expect((await send('[1,2]')).status).toBe(400);
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    const weird = { user: { id: [1] }, connection: { id: { x: 1 }, accounts: 'none' } };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
  });

  it('returns 500 when the secret or webhook URL is not configured', async () => {
    delete process.env.POWENS_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(accountSynced))).status).toBe(500);
    process.env.POWENS_WEBHOOK_SECRET = SECRET;
    delete process.env.POWENS_WEBHOOK_URL;
    expect((await send(JSON.stringify(accountSynced))).status).toBe(500);
    process.env.POWENS_WEBHOOK_URL = 'not a url';
    expect((await send(JSON.stringify(accountSynced))).status).toBe(500);
  });
});

describe('helpers', () => {
  it('reproduces the shape of the example in the Powens docs', () => {
    // BASE_64(HMAC_SHA256('POST./v1/webhook-listener.2022-06-27T11:08:52.577831Z.{"id": 1, ...}', secret_key))
    const body = Buffer.from('{"id": 1, "state": "done"}');
    const expected = crypto
      .createHmac('sha256', SECRET)
      .update('POST./v1/webhook-listener.2022-06-27T11:08:52.577831Z.{"id": 1, "state": "done"}')
      .digest('base64');
    const args = { rawBody: body, date: DATE, path: '/v1/webhook-listener', secret: SECRET };
    expect(verifyPowensSignature({ ...args, signature: expected })).toEqual({ valid: true });
    expect(verifyPowensSignature({ ...args, signature: ['a'] }).valid).toBe(false);
  });

  it('extracts the signed path from the configured URL', () => {
    expect(signedPathFromUrl('https://example.com/v1/webhook-listener?x=1')).toBe('/v1/webhook-listener');
    expect(signedPathFromUrl('')).toBeNull();
  });
});
