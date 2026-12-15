const crypto = require('crypto');
const request = require('supertest');

// Synthetic webhook key
const KEY = 'test_talkable_webhook_key_8d1f';
process.env.TALKABLE_WEBHOOK_KEY = KEY;
delete process.env.TALKABLE_REQUIRE_TIMESTAMP;

const { app, verifyTalkableSignature, detectAction } = require('../src/index');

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
  campaign_id: 12345,
  referral_status: 'approved',
  advocate_email: 'advocate@example.com',
  friend_email: 'friend@example.com',
};
const sendReward = { description: 'Advocate reward', amount: 10, coupon_code: 'THANKS10', reason: 'referral', site_id: '1' };

// Talkable's scheme: base64 of the lowercase hex HMAC-SHA256 digest text
function sign(message, key = KEY) {
  return Buffer.from(crypto.createHmac('sha256', key).update(message).digest('hex')).toString('base64');
}
const nowSeconds = () => String(Math.floor(Date.now() / 1000));

function send(rawBody, { signature, timestamp = null, contentType = 'application/json' } = {}) {
  const sig = signature === undefined ? sign(timestamp ? `${timestamp}.${rawBody}` : rawBody) : signature;
  let req = request(app).post('/webhooks/talkable').set('Content-Type', contentType);
  if (sig !== null) req = req.set('X-Talkable-Signature', sig);
  if (timestamp !== null) req = req.set('X-Talkable-Timestamp', timestamp);
  return req.send(rawBody);
}

describe('Talkable webhook verification', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env.TALKABLE_WEBHOOK_KEY = KEY;
    delete process.env.TALKABLE_REQUIRE_TIMESTAMP;
    delete process.env.TALKABLE_WEBHOOK_TOLERANCE_SECONDS;
  });

  describe('known answers', () => {
    it('default mode', () => {
      expect(sign(DOCS_BODY, DOCS_KEY)).toBe(DOCS_SIGNATURE);
      expect(verifyTalkableSignature(Buffer.from(DOCS_BODY), DOCS_SIGNATURE, undefined, DOCS_KEY)).toEqual({ valid: true });
    });

    it('timestamp mode', () => {
      expect(sign(`${DOCS_TIMESTAMP}.${DOCS_BODY}`, DOCS_KEY)).toBe(DOCS_TIMESTAMP_SIGNATURE);
      const verifyAt = (now, toleranceSeconds) =>
        verifyTalkableSignature(Buffer.from(DOCS_BODY), DOCS_TIMESTAMP_SIGNATURE, DOCS_TIMESTAMP, DOCS_KEY, {
          now,
          toleranceSeconds,
        });
      // No window by default: the documented (old) timestamp verifies today
      expect(verifyTalkableSignature(Buffer.from(DOCS_BODY), DOCS_TIMESTAMP_SIGNATURE, DOCS_TIMESTAMP, DOCS_KEY)).toEqual({
        valid: true,
      });
      expect(verifyAt(Number(DOCS_TIMESTAMP) + 300, 300)).toEqual({ valid: true });
      expect(verifyAt(Number(DOCS_TIMESTAMP) + 301, 300).error).toBe('Timestamp outside the tolerance window');
    });

    it('through the endpoint', async () => {
      process.env.TALKABLE_WEBHOOK_KEY = DOCS_KEY;
      const res = await send(DOCS_BODY, { signature: DOCS_SIGNATURE });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ received: true });
    });
  });

  describe('default mode', () => {
    it('accepts a Referral status change with an action attribute', async () => {
      expect((await send(JSON.stringify(referralStatusChange))).status).toBe(200);
      expect(logSpy).toHaveBeenCalledWith(
        'referral_status_change: approved (advocate advocate@example.com, friend friend@example.com)'
      );
    });

    it('recognises a Send reward body by its default fields', async () => {
      expect((await send(JSON.stringify(sendReward))).status).toBe(200);
      expect(logSpy).toHaveBeenCalledWith('send_reward: referral reward 10 coupon THANKS10');
    });

    it('logs and accepts bodies it cannot classify', async () => {
      expect((await send(JSON.stringify({ site_id: '1', email: 'a@example.com' }))).status).toBe(200);
      expect(logSpy).toHaveBeenCalledWith('Unhandled Talkable action: unknown');
    });

    it('verifies the exact bytes received, for any content type', async () => {
      const raw = '{\n  "email": "café@example.com",   "site_id": "1"\n}';
      expect((await send(raw)).status).toBe(200);
      expect((await send(raw, { contentType: 'text/plain' })).status).toBe(200);
    });

    it('rejects a missing or empty signature', async () => {
      const raw = JSON.stringify(sendReward);
      expect((await send(raw, { signature: null })).status).toBe(401);
      expect((await send(raw, { signature: '' })).status).toBe(401);
    });

    it('rejects a wrong key and a tampered body', async () => {
      const raw = JSON.stringify(sendReward);
      expect((await send(raw, { signature: sign(raw, 'another-key') })).status).toBe(401);
      expect((await send(raw.replace('THANKS10', 'THANKS99'), { signature: sign(raw) })).status).toBe(401);
    });

    it('rejects other encodings of the digest', async () => {
      const raw = JSON.stringify(sendReward);
      const hex = crypto.createHmac('sha256', KEY).update(raw).digest('hex');
      const malformed = [
        crypto.createHmac('sha256', KEY).update(raw).digest('base64'), // base64 of raw digest bytes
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

    it('rejects an untimestamped request once the timestamp is required', async () => {
      process.env.TALKABLE_REQUIRE_TIMESTAMP = 'true';
      expect((await send(JSON.stringify(sendReward))).status).toBe(401);
    });
  });

  describe('timestamp mode', () => {
    it('accepts a fresh timestamp signed with the body', async () => {
      expect((await send(JSON.stringify(sendReward), { timestamp: nowSeconds() })).status).toBe(200);
      process.env.TALKABLE_REQUIRE_TIMESTAMP = 'true';
      expect((await send(JSON.stringify(sendReward), { timestamp: nowSeconds() })).status).toBe(200);
    });

    it('applies no timestamp window by default, or with TALKABLE_WEBHOOK_TOLERANCE_SECONDS=0', async () => {
      const raw = JSON.stringify(sendReward);
      const old = String(Math.floor(Date.now() / 1000) - 86400);
      expect((await send(raw, { timestamp: old })).status).toBe(200);
      process.env.TALKABLE_WEBHOOK_TOLERANCE_SECONDS = '0';
      expect((await send(raw, { timestamp: old })).status).toBe(200);
    });

    it('with TALKABLE_WEBHOOK_TOLERANCE_SECONDS=300, rejects a stale or future timestamp', async () => {
      process.env.TALKABLE_WEBHOOK_TOLERANCE_SECONDS = '300';
      const raw = JSON.stringify(sendReward);
      const now = Math.floor(Date.now() / 1000);
      expect((await send(raw, { timestamp: String(now - 301) })).status).toBe(401);
      expect((await send(raw, { timestamp: String(now + 301) })).status).toBe(401);
      expect((await send(raw, { timestamp: String(now - 240) })).status).toBe(200);
      // The window applies only when a timestamp is sent
      expect((await send(raw)).status).toBe(200);
    });

    it('rejects a non-digit or empty timestamp', async () => {
      const raw = JSON.stringify(sendReward);
      for (const timestamp of ['1.5e9', '-1762070400', `${nowSeconds()}abc`, '0x10', '']) {
        expect((await send(raw, { timestamp, signature: sign(`${timestamp}.${raw}`) })).status).toBe(401);
      }
    });

    it('rejects a body-only signature when a timestamp header is present', async () => {
      const raw = JSON.stringify(sendReward);
      expect((await send(raw, { timestamp: nowSeconds(), signature: sign(raw) })).status).toBe(401);
    });

    it('rejects a timestamped signature when the header was stripped', async () => {
      const raw = JSON.stringify(sendReward);
      expect((await send(raw, { signature: sign(`${nowSeconds()}.${raw}`) })).status).toBe(401);
    });

    it('rejects a timestamp swapped for another fresh one', async () => {
      const raw = JSON.stringify(sendReward);
      const now = Math.floor(Date.now() / 1000);
      const signature = sign(`${now - 5}.${raw}`);
      expect((await send(raw, { timestamp: String(now), signature })).status).toBe(401);
    });
  });

  describe('body handling', () => {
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
});

describe('detectAction', () => {
  it('prefers the action attribute, then the default fields', () => {
    expect(detectAction({ action: 'sync_signups', reason: 'x' })).toBe('sync_signups');
    expect(detectAction({ referral_status: 'approved' })).toBe('referral');
    expect(detectAction({ refund_subtotal: 5 })).toBe('refund');
    expect(detectAction({ share_type: 'email' })).toBe('offer_share');
    expect(detectAction({ event_number: 'A1', type: 'Purchase' })).toBe('event');
  });
});

describe('verifyTalkableSignature', () => {
  it('rejects non-string and whitespace-padded headers', () => {
    const body = Buffer.from(DOCS_BODY);
    expect(verifyTalkableSignature(body, undefined, undefined, DOCS_KEY).valid).toBe(false);
    expect(verifyTalkableSignature(body, [DOCS_SIGNATURE], undefined, DOCS_KEY).valid).toBe(false);
    expect(verifyTalkableSignature(body, `${DOCS_SIGNATURE}\n`, undefined, DOCS_KEY).valid).toBe(false);
    expect(verifyTalkableSignature(body, DOCS_SIGNATURE, ['1'], DOCS_KEY).valid).toBe(false);
  });
});
