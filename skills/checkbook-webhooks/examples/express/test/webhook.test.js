const crypto = require('crypto');
const request = require('supertest');

// Synthetic webhook key in the same shape as Checkbook's (letters and numbers, used as UTF-8 text)
const KEY = 'a7c3e91f0b2d4c6e8f1a3b5c7d9e0f2a4';
process.env.CHECKBOOK_WEBHOOK_KEY = KEY;

const { app, verifyCheckbookSignature, parseSignatureHeader } = require('../src/index');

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
const wallet = {
  amount: 500.0,
  balance: 1852.23,
  id: '5b7946d45a7a4c7eb457cb7fe05250b3',
  type: 'PREFUND_ACCOUNT',
  user_id: 'bb100683cfa34ed9a17e42de91e1ea28',
  description: 'Dinner party Dundie Award refund',
};

// Checkbook signs the raw body followed by the nonce: hex(HMAC-SHA256(key, body + nonce))
function sign(body, nonce, key = KEY) {
  return crypto.createHmac('sha256', key).update(body + nonce).digest('hex');
}

function header(body, nonce = '1765811234', key = KEY) {
  return `nonce=${nonce},signature=${sign(body, nonce, key)}`;
}

function send(rawBody, { signature = header(rawBody), contentType = 'application/json' } = {}) {
  let req = request(app).post('/webhooks/checkbook').set('Content-Type', contentType);
  if (signature !== null) req = req.set('signature', signature);
  return req.send(rawBody);
}

describe('Checkbook published example', () => {
  it('reproduces the documented signature', () => {
    const hex = sign(DOCS_BODY, DOCS_NONCE, DOCS_KEY);
    expect(hex.startsWith('ee23a8e1')).toBe(true);
    expect(hex.endsWith('bb2')).toBe(true);
    expect(hex).toBe(DOCS_SIGNATURE);
  });

  it('verifies the documented request', () => {
    const docsHeader = `nonce=${DOCS_NONCE},signature=${DOCS_SIGNATURE}`;
    expect(verifyCheckbookSignature(Buffer.from(DOCS_BODY), docsHeader, DOCS_KEY)).toBe(true);
    expect(verifyCheckbookSignature(Buffer.from(DOCS_BODY), docsHeader, KEY)).toBe(false);
  });

  it('accepts the documented request end to end', async () => {
    process.env.CHECKBOOK_WEBHOOK_KEY = DOCS_KEY;
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const res = await send(DOCS_BODY, { signature: `nonce=${DOCS_NONCE},signature=${DOCS_SIGNATURE}` });
      expect(res.status).toBe(200);
      expect(log).toHaveBeenCalledWith('Unhandled Checkbook webhook type: (none)');
    } finally {
      process.env.CHECKBOOK_WEBHOOK_KEY = KEY;
      log.mockRestore();
    }
  });
});

describe('Checkbook webhook route', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('accepts a payment (CHECK) status update', async () => {
    const res = await send(JSON.stringify(payment));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith('Payment 8b0ececd521c425db52cddf8d6930d54 is IN_PROCESS via ACH');
  });

  it('accepts INVOICE and PREFUND_ACCOUNT webhooks', async () => {
    expect((await send(JSON.stringify(invoice))).status).toBe(200);
    expect((await send(JSON.stringify(wallet))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Invoice 438fd2d78d7b4b579d6d0968633768f3 is PAID');
    expect(logSpy).toHaveBeenCalledWith('Wallet 5b7946d45a7a4c7eb457cb7fe05250b3 received 500 (balance 1852.23)');
  });

  it('accepts optional whitespace after the comma', async () => {
    const raw = JSON.stringify(payment);
    const signature = sign(raw, '42');
    expect((await send(raw, { signature: `nonce=42, signature=${signature}` })).status).toBe(200);
    expect((await send(raw, { signature: `nonce=42,  signature=${signature}` })).status).toBe(200);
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
    const raw = JSON.stringify(payment);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { signature: '' })).status).toBe(401);
  });

  it('rejects a signature made with the wrong key', async () => {
    const raw = JSON.stringify(payment);
    expect((await send(raw, { signature: header(raw, '7', 'another-key') })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const raw = JSON.stringify(payment);
    const tampered = raw.replace('IN_PROCESS', 'PAID');
    expect((await send(tampered, { signature: header(raw, '7') })).status).toBe(401);
  });

  it('rejects a signature computed for a different nonce', async () => {
    const raw = JSON.stringify(payment);
    expect((await send(raw, { signature: `nonce=8,signature=${sign(raw, '7')}` })).status).toBe(401);
  });

  it('rejects a signature over the body alone (nonce not appended)', async () => {
    const raw = JSON.stringify(payment);
    const bodyOnly = crypto.createHmac('sha256', KEY).update(raw).digest('hex');
    expect((await send(raw, { signature: `nonce=7,signature=${bodyOnly}` })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    const raw = JSON.stringify(payment);
    const hex = sign(raw, '7');
    const malformed = [
      hex, // bare hex
      `signature=${hex}`, // no nonce
      `signature=${hex},nonce=7`, // reversed order
      `nonce=7;signature=${hex}`, // wrong separator
      `nonce=,signature=${hex}`, // empty nonce
      `nonce=7,signature=${hex.toUpperCase()}`, // uppercase hex
      `nonce=7,signature=${hex.slice(0, -1)}`, // short
      `nonce=7,signature=${hex}0`, // long
      `nonce=7,signature=${Buffer.from(hex, 'hex').toString('base64')}`, // base64
      `nonce=7,signature=sha256=${hex}`, // prefixed
    ];
    for (const signature of malformed) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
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
    const weird = { id: { nested: true }, status: ['PAID'], type: 'CHECK', deposit_option: 7 };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
    expect((await send(JSON.stringify({ ...weird, type: 'PREFUND_ACCOUNT', amount: '5' }))).status).toBe(200);
  });

  it('returns 500 when the webhook key is not configured', async () => {
    delete process.env.CHECKBOOK_WEBHOOK_KEY;
    try {
      expect((await send(JSON.stringify(payment))).status).toBe(500);
    } finally {
      process.env.CHECKBOOK_WEBHOOK_KEY = KEY;
    }
  });
});

describe('parseSignatureHeader', () => {
  it('extracts the nonce and signature, or returns null', () => {
    const hex = 'a'.repeat(64);
    expect(parseSignatureHeader(`nonce=123,signature=${hex}`)).toEqual({ nonce: '123', signature: hex });
    expect(parseSignatureHeader(`nonce=1 2,signature=${hex}`)).toBeNull();
    expect(parseSignatureHeader(undefined)).toBeNull();
    expect(parseSignatureHeader(['a'])).toBeNull();
  });
});
