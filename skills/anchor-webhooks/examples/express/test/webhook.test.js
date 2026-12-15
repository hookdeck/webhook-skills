const crypto = require('crypto');
const request = require('supertest');

// Synthetic token (Anchor lets you choose it when creating the webhook)
const TOKEN = 'test_anchor_token_5f2c9e';
process.env.ANCHOR_WEBHOOK_SECRET = TOKEN;

const { app, verifyAnchorSignature } = require('../src/index');

// Known answer from the JavaScript sample in Anchor's "Securing your Webhooks" docs
const DOCS_TOKEN = '1234';
const DOCS_BODY = '{"hello": "world"}';
const DOCS_SIGNATURE = 'NDlhNDE3NGQ1ODI2ZTUzNWU2NDg1NDVhNWJiNTU3NDU4OGJhZWVjZA==';

// Event shape from Anchor's Webhooks overview
const payinReceived = {
  data: {
    id: '17314910010651037850-anc_py_et',
    type: 'payin.received',
    attributes: { createdAt: '2024-11-13T09:43:21.065172119' },
    relationships: { payIn: { data: { id: '17314909327443804742-anc_py', type: 'PayIn' } } },
  },
};
const accountOpened = {
  data: {
    id: '1696926867868-anc_et',
    type: 'account.opened',
    attributes: { createdAt: '2023-10-10T08:34:27.880392' },
    relationships: { account: { data: { id: '0004702294260-anc_acc', type: 'DepositAccount' } } },
  },
  included: [{ id: '0004702294260-anc_acc', type: 'DepositAccount', attributes: { status: 'ACTIVE' } }],
};

// Anchor's scheme: base64 of the lowercase hex HMAC-SHA1 digest text
function sign(body, token = TOKEN) {
  return Buffer.from(crypto.createHmac('sha1', token).update(body).digest('hex')).toString('base64');
}

function send(rawBody, { signature = sign(rawBody), contentType = 'application/json' } = {}) {
  let req = request(app).post('/webhooks/anchor').set('Content-Type', contentType);
  if (signature !== null) req = req.set('x-anchor-signature', signature);
  return req.send(rawBody);
}

describe('Anchor webhook verification', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env.ANCHOR_WEBHOOK_SECRET = TOKEN;
  });

  it("matches the known answer from Anchor's docs", async () => {
    expect(sign(DOCS_BODY, DOCS_TOKEN)).toBe(DOCS_SIGNATURE);
    expect(verifyAnchorSignature(Buffer.from(DOCS_BODY), DOCS_SIGNATURE, DOCS_TOKEN)).toBe(true);
    process.env.ANCHOR_WEBHOOK_SECRET = DOCS_TOKEN;
    const res = await send(DOCS_BODY, { signature: DOCS_SIGNATURE });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith('Unhandled Anchor event: unknown');
  });

  it('rejects the docs example when the body loses its space', async () => {
    process.env.ANCHOR_WEBHOOK_SECRET = DOCS_TOKEN;
    expect((await send('{"hello":"world"}', { signature: DOCS_SIGNATURE })).status).toBe(401);
  });

  it('accepts a payin.received event', async () => {
    const res = await send(JSON.stringify(payinReceived));
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Anchor event 17314910010651037850-anc_py_et');
    expect(logSpy).toHaveBeenCalledWith(
      'payin.received: incoming money (payIn=PayIn:17314909327443804742-anc_py)'
    );
  });

  it('accepts an account.opened event with included resources', async () => {
    const res = await send(JSON.stringify(accountOpened));
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith(
      'account.opened: account event (account=DepositAccount:0004702294260-anc_acc)'
    );
  });

  it('logs and accepts events it does not handle', async () => {
    const body = { data: { id: 'evt_1', type: 'statement.completed' } };
    expect((await send(JSON.stringify(body))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled Anchor event: statement.completed');
  });

  it('verifies the exact bytes received, for any content type', async () => {
    const raw = '{\n  "data": {"id": "evt_1",  "type": "customer.created", "note": "café ☃"}\n}';
    expect((await send(raw)).status).toBe(200);
    expect((await send(raw, { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects a missing or empty signature with 401', async () => {
    const raw = JSON.stringify(payinReceived);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { signature: '' })).status).toBe(401);
  });

  it('rejects a signature made with the wrong token', async () => {
    const raw = JSON.stringify(payinReceived);
    expect((await send(raw, { signature: sign(raw, 'another-token') })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const raw = JSON.stringify(payinReceived);
    expect((await send(raw.replace('payin.received', 'payment.settled'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects other encodings of the digest', async () => {
    const raw = JSON.stringify(payinReceived);
    const hmac = () => crypto.createHmac('sha1', TOKEN).update(raw);
    const hex = hmac().digest('hex');
    const malformed = [
      hmac().digest('base64'), // base64 of the raw digest bytes (28 chars)
      hex, // bare hex
      Buffer.from(hex.toUpperCase()).toString('base64'), // base64 of UPPERCASE hex
      Buffer.from(crypto.createHmac('sha256', TOKEN).update(raw).digest('hex')).toString('base64'), // SHA-256
      sign(raw).slice(0, -2), // padding removed
      `${sign(raw)}x`, // trailing junk
      `sha1=${sign(raw)}`, // prefixed
    ];
    for (const signature of malformed) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON or a non-object body after a valid signature', async () => {
    for (const raw of ['not json', 'null', '[1,2]', '42', '"text"']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    const weird = { data: { id: 7, type: ['x'], relationships: { a: 'b', c: { data: 'd' } } } };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
    expect((await send(JSON.stringify({ data: 'x' }))).status).toBe(200);
  });

  it('returns 500 when the token is not configured', async () => {
    delete process.env.ANCHOR_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(payinReceived))).status).toBe(500);
  });
});

describe('verifyAnchorSignature', () => {
  it('rejects non-string headers and surrounding whitespace', () => {
    const body = Buffer.from(DOCS_BODY);
    expect(verifyAnchorSignature(body, undefined, DOCS_TOKEN)).toBe(false);
    expect(verifyAnchorSignature(body, [DOCS_SIGNATURE], DOCS_TOKEN)).toBe(false);
    expect(verifyAnchorSignature(body, `${DOCS_SIGNATURE}\n`, DOCS_TOKEN)).toBe(false);
    expect(verifyAnchorSignature(body, ` ${DOCS_SIGNATURE}`, DOCS_TOKEN)).toBe(false);
  });
});
