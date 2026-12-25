import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/refgrow/route';

const SECRET = 'test_refgrow_secret';
let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  process.env.REFGROW_WEBHOOK_SECRET = SECRET;
});
afterEach(() => {
  vi.restoreAllMocks();
});

// Matches Refgrow: "sha256=" + lowercase hex HMAC-SHA256 of the raw body
function sign(body: string, secret = SECRET): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
}

const PARTNER = { id: '456', email: 'partner@example.com' };
const CONVERSION = {
  referrer: PARTNER,
  referred: { id: '789', email: 'customer@example.com' },
  conversion: { id: '1001', amount: 99, commission_amount: 19.8, base_value: 99, reference: 'in_123' },
};
const PAYLOADS: Record<string, object> = {
  'conversion.created': CONVERSION,
  'conversion.updated': CONVERSION,
  'affiliate.created': { affiliate: { ...PARTNER, referral_code: 'partner20', status: 'active' } },
  'affiliate.updated': { affiliate: { id: 456, user_email: 'partner@example.com', status: 'active' } },
  'referral.created': { referral: { id: '789', email: 'customer@example.com', affiliate_id: '456', conversion_status: 'pending' } },
  'payout.created': { payout: { id: '12', amount: 250, method: 'paypal', conversions_settled: 3 }, affiliate: PARTNER },
  test: { data: { test: true, message: 'This is a test event from Refgrow' } },
};

function event(name: string): string {
  return JSON.stringify({ event: name, timestamp: 1798200000, project_id: '123', ...PAYLOADS[name] });
}

function post(body: string, headers: Record<string, string> = {}) {
  return POST(
    new NextRequest('http://localhost:3000/webhooks/refgrow', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    })
  );
}

const signed = (body: string, secret?: string) => ({ 'x-refgrow-signature': sign(body, secret) });

describe('Refgrow webhook signature verification', () => {
  it('accepts a valid signature', async () => {
    const body = event('conversion.created');
    const res = await post(body, signed(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('verifies the exact bytes, not a re-serialised body', async () => {
    const body = JSON.stringify(JSON.parse(event('payout.created')), null, 4) + '\n';
    expect((await post(body, signed(body))).status).toBe(200);
  });

  it('rejects a signature made with the wrong secret', async () => {
    const body = event('conversion.created');
    expect((await post(body, signed(body, 'another_secret'))).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const res = await post(event('payout.created'), signed(event('conversion.created')));
    expect(res.status).toBe(401);
  });

  it('rejects a missing signature header', async () => {
    expect((await post(event('conversion.created'))).status).toBe(401);
  });

  it.each([
    ['empty', ''],
    ['garbage', 'garbage'],
    ['no sha256= prefix', 'ab'.repeat(32)],
    ['too short', 'sha256=' + 'ab'.repeat(31)],
    ['too long', 'sha256=' + 'ab'.repeat(33)],
    ['non-hex characters', 'sha256=' + 'zz'.repeat(32)],
  ])('rejects a malformed signature (%s) without throwing', async (_name, signature) => {
    const res = await post(event('conversion.created'), { 'x-refgrow-signature': signature });
    expect(res.status).toBe(401);
  });

  it('returns 500 when the secret is not configured', async () => {
    delete process.env.REFGROW_WEBHOOK_SECRET;
    const body = event('conversion.created');
    expect((await post(body, signed(body))).status).toBe(500);
  });
});

describe('Refgrow event handling', () => {
  it.each(Object.keys(PAYLOADS))('handles %s', async (name) => {
    const body = event(name);
    expect((await post(body, signed(body))).status).toBe(200);
    expect(logSpy).not.toHaveBeenCalledWith(expect.stringMatching(/Unhandled|undefined/));
  });

  it('acknowledges unhandled events', async () => {
    const body = event('referral_canceled');
    expect((await post(body, signed(body))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled event: referral_canceled');
  });

  it('rejects a validly signed body that is not JSON', async () => {
    const body = 'not json';
    expect((await post(body, signed(body))).status).toBe(400);
  });
});
