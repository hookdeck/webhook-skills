import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// A throwaway RSA key pair stands in for zerohash's signing key in these tests.
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const webhookSecret = 'test_shared_secret';

// The route reads these at request time.
beforeAll(() => {
  process.env.ZEROHASH_WEBHOOK_SECRET = webhookSecret;
  process.env.ZEROHASH_RSA_PUBLIC_KEY = publicKey.export({ type: 'pkcs1', format: 'pem' }) as string;
});

/** Shared Secret method: hex HMAC-SHA256 of payload + timestamp. */
function signHmac(payload: string, timestamp: string, secret = webhookSecret): string {
  return crypto.createHmac('sha256', secret).update(payload + timestamp, 'utf8').digest('hex');
}

/** RSA method: hex RSA-PSS (SHA-256, maximum salt length) of payload + timestamp. */
function signRsa(payload: string, timestamp: string): string {
  return crypto
    .sign('sha256', Buffer.from(payload + timestamp, 'utf8'), {
      key: privateKey,
      padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
      saltLength: crypto.constants.RSA_PSS_SALTLEN_MAX_SIGN,
    })
    .toString('hex');
}

// The example body from zerohash's Trade Status update page.
const tradeBody = JSON.stringify({
  client_trade_id: 'b3fbcf52-95f9-4624-9309-4f1306bdb176',
  symbol: 'ETH/USD',
  timestamp: 1745554838289,
  trade_id: '26d68f16-f9d2-4ab3-847e-bccf6f03a35e',
  trade_state: 'terminated',
});

// The ACH credit example from zerohash's Payments status updates page.
const paymentBody = JSON.stringify({
  participant_code: 'ABC123',
  type: 'credit',
  transaction_id: 'e8641f4b-2098-4f86-95ba-711151cee6a9',
  account_label: 'general',
  payment_status: 'posted',
  expected_settlement_date: '2024-03-01',
});

function makeRequest(body: string, headers: Record<string, string>): NextRequest {
  return new NextRequest('http://localhost:3000/webhooks/zerohash', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
  });
}

describe('POST /webhooks/zerohash', () => {
  it('returns 400 when no signature header is sent', async () => {
    const { POST } = await import('../app/webhooks/zerohash/route');
    const res = await POST(makeRequest(tradeBody, { 'x-zh-hook-payload-type': 'trade.status_changed' }));
    expect(res.status).toBe(400);
  });

  it('accepts a valid Shared Secret signature', async () => {
    const { POST } = await import('../app/webhooks/zerohash/route');
    const timestamp = String(Date.now());
    const res = await POST(
      makeRequest(tradeBody, {
        'x-zh-hook-payload-type': 'trade.status_changed',
        'x-zh-hook-notification-id': 'notification_1',
        'x-zh-hook-timestamp': timestamp,
        'x-zh-hook-signature': signHmac(tradeBody, timestamp),
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('accepts a valid RSA signature', async () => {
    const { POST } = await import('../app/webhooks/zerohash/route');
    const timestamp = String(Date.now());
    const res = await POST(
      makeRequest(paymentBody, {
        'x-zh-hook-payload-type': 'payment_status_changed',
        'x-zh-hook-timestamp': timestamp,
        'x-zh-hook-rsa-signature': signRsa(paymentBody, timestamp),
      })
    );
    expect(res.status).toBe(200);
  });

  it('rejects an RSA signature over a different body', async () => {
    const { POST } = await import('../app/webhooks/zerohash/route');
    const timestamp = String(Date.now());
    const res = await POST(
      makeRequest(paymentBody, {
        'x-zh-hook-payload-type': 'payment_status_changed',
        'x-zh-hook-timestamp': timestamp,
        'x-zh-hook-rsa-signature': signRsa(tradeBody, timestamp),
      })
    );
    expect(res.status).toBe(400);
  });

  it('rejects a signature made with the wrong secret', async () => {
    const { POST } = await import('../app/webhooks/zerohash/route');
    const timestamp = String(Date.now());
    const res = await POST(
      makeRequest(tradeBody, {
        'x-zh-hook-payload-type': 'trade.status_changed',
        'x-zh-hook-timestamp': timestamp,
        'x-zh-hook-signature': signHmac(tradeBody, timestamp, 'wrong_secret'),
      })
    );
    expect(res.status).toBe(400);
  });

  it('rejects a timestamp outside the window', async () => {
    const { POST } = await import('../app/webhooks/zerohash/route');
    const timestamp = String(Date.now() - 10 * 60 * 1000);
    const res = await POST(
      makeRequest(tradeBody, {
        'x-zh-hook-payload-type': 'trade.status_changed',
        'x-zh-hook-timestamp': timestamp,
        'x-zh-hook-signature': signHmac(tradeBody, timestamp),
      })
    );
    expect(res.status).toBe(400);
  });

  it('rejects a timestamp in seconds, because zerohash sends milliseconds', async () => {
    const { POST } = await import('../app/webhooks/zerohash/route');
    const timestamp = String(Math.floor(Date.now() / 1000));
    const res = await POST(
      makeRequest(tradeBody, {
        'x-zh-hook-payload-type': 'trade.status_changed',
        'x-zh-hook-timestamp': timestamp,
        'x-zh-hook-signature': signHmac(tradeBody, timestamp),
      })
    );
    expect(res.status).toBe(400);
  });
});
