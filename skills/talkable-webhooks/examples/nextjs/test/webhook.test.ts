import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/talkable/route';
import { verifyTalkableSignature, detectAction } from '../lib/talkable';

// Synthetic webhook key
const KEY = 'test_talkable_webhook_key_8d1f';

// Known answers computed with Talkable's documented algorithm, using the key and body from
// Talkable's own examples (Talkable doesn't publish expected signatures)
const DOCS_KEY = 'my_webhook_secret';
const DOCS_BODY = '{"email":"person@example.com","site_id":"1"}';
const DOCS_TIMESTAMP = '1762070400';
const DOCS_SIGNATURE = 'YmM0MmUyNjhjODVjNGEwNjcxZjk5NzUzNWU2NWYyZmU4NDJhOGM3MGU2YzI5ZDc5YmY0Y2I2YTY3NGVkZmE3OA==';
const DOCS_TIMESTAMP_SIGNATURE =
  'ZGQ3YzkyMTgyMWJlZjAxOTdlZGYzMzBlOWU0NzVhZjczZTlhYjg2Nzc0MzdmN2E3N2Y4OWFkMmYzMDFhYzc4Nw==';

const referralStatusChange = {
  action: 'referral_status_change',
  site_id: '1',
  referral_status: 'approved',
  advocate_email: 'advocate@example.com',
  friend_email: 'friend@example.com',
};
const sendReward = { description: 'Advocate reward', amount: 10, coupon_code: 'THANKS10', reason: 'referral', site_id: '1' };

// Talkable's scheme: base64 of the lowercase hex HMAC-SHA256 digest text
function sign(message: string, key = KEY) {
  return Buffer.from(crypto.createHmac('sha256', key).update(message).digest('hex')).toString('base64');
}
const nowSeconds = () => String(Math.floor(Date.now() / 1000));

interface Options {
  signature?: string | null;
  timestamp?: string | null;
  contentType?: string;
}

function send(body: string, { signature, timestamp = null, contentType = 'application/json' }: Options = {}) {
  const sig = signature === undefined ? sign(timestamp !== null ? `${timestamp}.${body}` : body) : signature;
  const headers: Record<string, string> = { 'content-type': contentType };
  if (sig !== null) headers['x-talkable-signature'] = sig;
  if (timestamp !== null) headers['x-talkable-timestamp'] = timestamp;
  return POST(new NextRequest('http://localhost:3000/webhooks/talkable', { method: 'POST', headers, body }));
}

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  process.env.TALKABLE_WEBHOOK_KEY = KEY;
  delete process.env.TALKABLE_REQUIRE_TIMESTAMP;
  delete process.env.TALKABLE_WEBHOOK_TOLERANCE_SECONDS;
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('known answers', () => {
  it('default and timestamp modes', () => {
    expect(sign(DOCS_BODY, DOCS_KEY)).toBe(DOCS_SIGNATURE);
    expect(sign(`${DOCS_TIMESTAMP}.${DOCS_BODY}`, DOCS_KEY)).toBe(DOCS_TIMESTAMP_SIGNATURE);
    expect(verifyTalkableSignature(Buffer.from(DOCS_BODY), DOCS_SIGNATURE, null, DOCS_KEY)).toEqual({ valid: true });
    const verifyAt = (now?: number, toleranceSeconds?: number) =>
      verifyTalkableSignature(Buffer.from(DOCS_BODY), DOCS_TIMESTAMP_SIGNATURE, DOCS_TIMESTAMP, DOCS_KEY, {
        now,
        toleranceSeconds,
      });
    // No window by default: the documented (old) timestamp verifies today
    expect(verifyAt()).toEqual({ valid: true });
    expect(verifyAt(Number(DOCS_TIMESTAMP) + 300, 300)).toEqual({ valid: true });
    expect(verifyAt(Number(DOCS_TIMESTAMP) + 301, 300).error).toBe('Timestamp outside the tolerance window');
  });

  it('through the route', async () => {
    process.env.TALKABLE_WEBHOOK_KEY = DOCS_KEY;
    const res = await send(DOCS_BODY, { signature: DOCS_SIGNATURE });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });
});

describe('Talkable webhook route', () => {
  it('accepts a Referral status change and a Send reward body', async () => {
    expect((await send(JSON.stringify(referralStatusChange))).status).toBe(200);
    expect((await send(JSON.stringify(sendReward))).status).toBe(200);
    expect(log).toHaveBeenCalledWith(
      'referral_status_change: approved (advocate advocate@example.com, friend friend@example.com)'
    );
    expect(log).toHaveBeenCalledWith('send_reward: referral reward 10 coupon THANKS10');
  });

  it('verifies the exact bytes received, for any content type', async () => {
    const raw = '{\n  "email": "café@example.com",   "site_id": "1"\n}';
    expect((await send(raw)).status).toBe(200);
    expect((await send(raw, { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects missing, empty, wrong-key and tampered signatures', async () => {
    const raw = JSON.stringify(sendReward);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { signature: '' })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, 'another-key') })).status).toBe(401);
    expect((await send(raw.replace('THANKS10', 'THANKS99'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects other encodings of the digest', async () => {
    const raw = JSON.stringify(sendReward);
    const hex = crypto.createHmac('sha256', KEY).update(raw).digest('hex');
    const malformed = [
      crypto.createHmac('sha256', KEY).update(raw).digest('base64'),
      hex,
      Buffer.from(hex.toUpperCase()).toString('base64'),
      sign(raw).slice(0, -2),
      `${sign(raw)}x`,
      `sha256=${sign(raw)}`,
    ];
    for (const signature of malformed) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('accepts any signed timestamp by default and rejects malformed ones', async () => {
    const raw = JSON.stringify(sendReward);
    const now = Math.floor(Date.now() / 1000);
    expect((await send(raw, { timestamp: nowSeconds() })).status).toBe(200);
    expect((await send(raw, { timestamp: String(now - 86400) })).status).toBe(200);
    process.env.TALKABLE_WEBHOOK_TOLERANCE_SECONDS = '0';
    expect((await send(raw, { timestamp: String(now - 86400) })).status).toBe(200);
    for (const timestamp of ['1.5e9', '-1762070400', `${now}abc`, '0x10']) {
      expect((await send(raw, { timestamp, signature: sign(`${timestamp}.${raw}`) })).status).toBe(401);
    }
  });

  it('with TALKABLE_WEBHOOK_TOLERANCE_SECONDS=300, rejects a stale or future timestamp', async () => {
    process.env.TALKABLE_WEBHOOK_TOLERANCE_SECONDS = '300';
    const raw = JSON.stringify(sendReward);
    const now = Math.floor(Date.now() / 1000);
    expect((await send(raw, { timestamp: String(now - 301) })).status).toBe(401);
    expect((await send(raw, { timestamp: String(now + 301) })).status).toBe(401);
    expect((await send(raw, { timestamp: String(now - 240) })).status).toBe(200);
    expect((await send(raw)).status).toBe(200);
  });

  it('binds the signature to the timestamp', async () => {
    const raw = JSON.stringify(sendReward);
    const now = Math.floor(Date.now() / 1000);
    expect((await send(raw, { timestamp: String(now), signature: sign(raw) })).status).toBe(401);
    expect((await send(raw, { signature: sign(`${now}.${raw}`) })).status).toBe(401);
    expect((await send(raw, { timestamp: String(now), signature: sign(`${now - 5}.${raw}`) })).status).toBe(401);
  });

  it('requires a timestamp when TALKABLE_REQUIRE_TIMESTAMP=true', async () => {
    process.env.TALKABLE_REQUIRE_TIMESTAMP = 'true';
    const raw = JSON.stringify(sendReward);
    expect((await send(raw)).status).toBe(401);
    expect((await send(raw, { timestamp: nowSeconds() })).status).toBe(200);
  });

  it('returns 400 for invalid JSON or a non-object body after a valid signature', async () => {
    for (const raw of ['not json', 'null', '[1,2]', '42', '"text"']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    const weird = { action: ['x'], referral_status: { a: 1 }, advocate_email: null };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
  });

  it('returns 500 when the key is not configured', async () => {
    delete process.env.TALKABLE_WEBHOOK_KEY;
    expect((await send(JSON.stringify(sendReward))).status).toBe(500);
  });
});

describe('detectAction', () => {
  it('prefers the action attribute, then the default fields', () => {
    expect(detectAction({ action: 'sync_signups', reason: 'x' })).toBe('sync_signups');
    expect(detectAction({ referral_status: 'approved' })).toBe('referral');
    expect(detectAction({ reason: 'signup', amount: 5 })).toBe('send_reward');
    expect(detectAction({ email: 'a@example.com' })).toBe('unknown');
  });
});

describe('verifyTalkableSignature', () => {
  it('rejects missing and whitespace-padded headers', () => {
    const body = Buffer.from(DOCS_BODY);
    expect(verifyTalkableSignature(body, null, null, DOCS_KEY).valid).toBe(false);
    expect(verifyTalkableSignature(body, `${DOCS_SIGNATURE}\n`, null, DOCS_KEY).valid).toBe(false);
    expect(verifyTalkableSignature(body, DOCS_SIGNATURE, '', DOCS_KEY).valid).toBe(false);
  });
});
