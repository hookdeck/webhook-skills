// Generated with: bitgo-webhooks skill
// https://github.com/hookdeck/webhook-skills

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { POST } from '../app/webhooks/bitgo/route';
import { verifyBitGoSignature } from '../lib/verify-bitgo';

const SECRET = 'bitgo_synthetic_webhook_secret_5e2d';
// Bodies from BitGo's Crypto-as-a-Service payload examples (transfer trimmed to its main fields).
const BODY = '{"hash":"abbea60e9d0f9a2c480344f454b747e2e64ebcc96e3a819ccf87adddeb808e2b","transfer":"6995f3e4382a02d65d57e6ea60e8513d","coin":"ofctusd","type":"transfer","state":"confirmed","wallet":"6967dbd76e03e014ca3ccec6839a046a","walletType":"trading","transferType":"receive","value":10000,"valueString":"10000"}';
const BODY2 = '{"type":"pendingapproval","pendingApprovalType":"transactionRequest","pendingApprovalId":"699727b1281a7931afe20b3549a9d93d","walletId":"6967dbd76e03e014ca3ccec6839a046a","walletLabel":"TestUser+3-ofc-wallet","state":"approved","simulation":false}';

const sign = (body: string, key: string | Buffer = SECRET) =>
  '' + crypto.createHmac('sha256', key).update(body).digest('hex');

const post = (body: string, signature?: string, headers: Record<string, string> = {}) =>
  POST(
    new Request('http://localhost/webhooks/bitgo', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...headers,
        ...(signature === undefined ? {} : { 'x-signature-sha256': signature }),
      },
      body,
    })
  );

beforeEach(() => {
  process.env.BITGO_WEBHOOK_SECRET = SECRET;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('verifyBitGoSignature', () => {
  it('accepts hex and rejects base64', () => {
    expect(verifyBitGoSignature(BODY, sign(BODY), SECRET)).toBe(true);
    const other = '' + crypto.createHmac('sha256', SECRET).update(BODY).digest('base64');
    expect(verifyBitGoSignature(BODY, other, SECRET)).toBe(false);
  });

});

describe('/webhooks/bitgo', () => {

  it('accepts a valid signature', async () => {
    const res = await post(BODY, sign(BODY));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, type: 'transfer', wallet: '6967dbd76e03e014ca3ccec6839a046a' });
  });

  it('rejects another secret, a tampered body and a missing signature header', async () => {
    expect((await post(BODY, sign(BODY, 'wrong_secret'))).status).toBe(401);
    expect((await post(BODY.replace('"state":"confirmed"', '"state":"failed"'), sign(BODY))).status).toBe(401);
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
