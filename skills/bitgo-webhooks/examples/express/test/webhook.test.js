// Generated with: bitgo-webhooks skill
// https://github.com/hookdeck/webhook-skills

const crypto = require('crypto');
const request = require('supertest');

// Synthetic secret
const SECRET = 'bitgo_synthetic_webhook_secret_5e2d';
process.env.BITGO_WEBHOOK_SECRET = SECRET;

const { app, verifyBitGoSignature } = require('../src/index');

// Bodies from BitGo's Crypto-as-a-Service payload examples (transfer trimmed to its main fields).
const BODY = '{"hash":"abbea60e9d0f9a2c480344f454b747e2e64ebcc96e3a819ccf87adddeb808e2b","transfer":"6995f3e4382a02d65d57e6ea60e8513d","coin":"ofctusd","type":"transfer","state":"confirmed","wallet":"6967dbd76e03e014ca3ccec6839a046a","walletType":"trading","transferType":"receive","value":10000,"valueString":"10000"}';
const BODY2 = '{"type":"pendingapproval","pendingApprovalType":"transactionRequest","pendingApprovalId":"699727b1281a7931afe20b3549a9d93d","walletId":"6967dbd76e03e014ca3ccec6839a046a","walletLabel":"TestUser+3-ofc-wallet","state":"approved","simulation":false}';
const BODY3 = '{"enterpriseId":"6967d9efb19e363649a0a30559ae29ec","organizationId":"695d68b362ce13d38fa6a4fe","walletId":"6994da8007e963313a01c6a77e28f94a","txRequestId":"c8450292-61f8-406d-bdc7-c1ca4bbb8147","txRequestVersion":10,"webhookType":"txRequest","sequenceIds":[],"oldState":"pendingDelivery","newState":"delivered"}';

const sign = (body, key = SECRET) => '' + crypto.createHmac('sha256', key).update(body).digest('hex');

const post = (body, signature, headers = {}) => {
  const req = request(app).post('/webhooks/bitgo').set('Content-Type', 'application/json').set(headers);
  if (signature !== undefined) req.set('X-Signature-SHA256', signature);
  return req.send(body);
};

beforeEach(() => {
  process.env.BITGO_WEBHOOK_SECRET = SECRET;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('verifyBitGoSignature', () => {
  it('accepts a signature over the raw body', () => {
    expect(verifyBitGoSignature(BODY, sign(BODY), SECRET)).toBe(true);
  });

  it('rejects a base64 digest: BitGo sends hex', () => {
    const other = '' + crypto.createHmac('sha256', SECRET).update(BODY).digest('base64');
    expect(verifyBitGoSignature(BODY, other, SECRET)).toBe(false);
  });

});

describe('/webhooks/bitgo', () => {

  it('accepts a valid signature', async () => {
    const res = await post(BODY, sign(BODY));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true, type: 'transfer', wallet: '6967dbd76e03e014ca3ccec6839a046a' });
  });

  it('handles a second event type', async () => {
    const res = await post(BODY2, sign(BODY2));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true, type: 'pendingapproval', wallet: '6967dbd76e03e014ca3ccec6839a046a' });
  });

  it('reads the type from webhookType on transaction requests', async () => {
    const res = await post(BODY3, sign(BODY3));
    expect(res.status).toBe(200);
    expect(res.body.type).toBe('txRequest');
  });

  it('rejects a signature made with another secret', async () => {
    expect((await post(BODY, sign(BODY, 'wrong_secret'))).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    expect((await post(BODY.replace('"state":"confirmed"', '"state":"failed"'), sign(BODY))).status).toBe(401);
  });

  it('rejects a missing signature header', async () => {
    expect((await post(BODY)).status).toBe(401);
  });

  it('accepts a secret with a trailing newline', async () => {
    process.env.BITGO_WEBHOOK_SECRET = `${SECRET}\n`;
    expect((await post(BODY, sign(BODY))).status).toBe(200);
  });

  it('returns 400 for invalid JSON after a valid signature', async () => {
    const body = '{"truncated": ';
    expect((await post(body, sign(body))).status).toBe(400);
  });

  it('returns 500 when BITGO_WEBHOOK_SECRET is not set', async () => {
    delete process.env.BITGO_WEBHOOK_SECRET;
    expect((await post(BODY, sign(BODY))).status).toBe(500);
  });
});
