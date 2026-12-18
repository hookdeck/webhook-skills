import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/ampost/route';

// Ampost secrets look like whsec_...; the whole string is the HMAC key
const SECRET = 'whsec_test_secret_key_123';

const nowTs = () => String(Math.floor(Date.now() / 1000));

function digest(body: string, timestamp: string, secret = SECRET): string {
  const signed = Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), Buffer.from(body)]);
  return crypto.createHmac('sha256', secret).update(signed).digest('hex');
}

function makeRequest(body: string, headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost:3000/webhooks/ampost', {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function signed(body: string, opts: { timestamp?: string; signature?: string | null; contentType?: string } = {}) {
  const timestamp = opts.timestamp ?? nowTs();
  const headers: Record<string, string> = { 'ampost-timestamp': timestamp };
  if (opts.contentType) headers['content-type'] = opts.contentType;
  const sig = opts.signature === undefined ? `sha256=${digest(body, timestamp)}` : opts.signature;
  if (sig !== null) headers['ampost-signature'] = sig;
  return makeRequest(body, headers);
}

// Payloads follow Ampost's documented envelope { id, type, createdAt, data } and examples
const published = JSON.stringify({"id": "2c8e4a6f-1b3d-4f5a-9e7c-8d2b4f6a1c35", "type": "post.published", "createdAt": "2026-10-08T15:00:00.000Z", "data": {"post": {"id": "7f1c2a9e-4b1d-4c55-9a0e-2f6d8b3c1a10", "status": "published", "platforms": ["instagram", "facebook"], "text": "Launch day: Ampost publishes everywhere from one API.", "metadata": {"campaignId": "launch-2026"}}}});
const platformFailed = JSON.stringify({"id": "5d1f3b7a-9c2e-4a6d-8b4f-1e3c5a7d9b26", "type": "post.platform.failed", "createdAt": "2026-10-08T15:00:05.000Z", "data": {"post": {"id": "7f1c2a9e-4b1d-4c55-9a0e-2f6d8b3c1a10", "status": "partial", "platforms": ["instagram", "facebook"], "text": "Launch day: Ampost publishes everywhere from one API.", "metadata": {"campaignId": "launch-2026"}}, "platformPost": {"platform": "facebook", "status": "failed", "publishedUrl": null, "error": {"code": "PLATFORM_ERROR", "message": "Facebook could not publish the post", "retryable": true, "platformCode": null, "platformSubcode": null}}}});
const disconnected = JSON.stringify({"id": "4a9e2c7b-3d1f-4b8a-9c6e-1f5d3b7a9e28", "type": "account.disconnected", "createdAt": "2026-10-06T12:20:00.000Z", "data": {"account": {"id": "c41d8e2f-6a3b-4f9c-b1e5-7d2a9c4e6f80", "platform": "instagram", "platformSetId": "0b6e4d2a-9c3f-4e1b-8a7d-5f2c1e9b3d40", "platformAccountId": "17841400000000000", "username": "ampost.io", "status": "revoked", "tokenHealth": "inactive", "health": {"canPost": false, "needsReconnect": true, "issues": [{"code": "ACCOUNT_REVOKED", "severity": "error", "message": "The account is disconnected. Reconnect it with accounts_connect and its accountId."}]}}}});
const needsReconnect = JSON.stringify({"id": "8b3d5f7a-2c4e-4b6d-9f1a-3e5c7a9b1d42", "type": "account.needs_reconnect", "createdAt": "2026-10-06T12:25:00.000Z", "data": {"account": {"id": "c41d8e2f-6a3b-4f9c-b1e5-7d2a9c4e6f80", "platform": "instagram", "platformSetId": "0b6e4d2a-9c3f-4e1b-8a7d-5f2c1e9b3d40", "platformAccountId": "17841400000000000", "username": "ampost.io", "status": "expiring", "tokenHealth": "inactive", "health": {"canPost": false, "needsReconnect": true, "issues": [{"code": "ACCOUNT_REVOKED", "severity": "error", "message": "The account is disconnected. Reconnect it with accounts_connect and its accountId."}]}}}});
const testEvent = JSON.stringify({"id": "2c8e4a6f-1b3d-4f5a-9e7c-8d2b4f6a1c36", "type": "webhook.test", "createdAt": "2026-10-08T15:00:00.000Z", "data": {}});

describe('Ampost webhook', () => {
  beforeEach(() => {
    process.env.AMPOST_WEBHOOK_SECRET = SECRET;
    delete process.env.AMPOST_WEBHOOK_TOLERANCE_SECONDS;
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['post.published', published],
    ['post.platform.failed', platformFailed],
    ['account.disconnected', disconnected],
    ['account.needs_reconnect', needsReconnect],
    ['webhook.test', testEvent],
  ])('accepts a signed %s event', async (_name, body) => {
    const res = await POST(signed(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('logs unhandled events and returns 200', async () => {
    const res = await POST(signed(JSON.stringify({ id: 'evt', type: 'something.new', data: {} })));
    expect(res.status).toBe(200);
    expect(console.log).toHaveBeenCalledWith('Unhandled event: something.new');
  });

  it('accepts a bare digest without the sha256= prefix', async () => {
    const ts = nowTs();
    expect((await POST(signed(published, { timestamp: ts, signature: digest(published, ts) }))).status).toBe(200);
  });

  it('accepts an uppercase hex digest', async () => {
    const ts = nowTs();
    expect((await POST(signed(published, { timestamp: ts, signature: `sha256=${digest(published, ts).toUpperCase()}` }))).status).toBe(200);
  });

  it('verifies the exact bytes, including non-ASCII and non-JSON content types', async () => {
    const body = JSON.stringify({ type: 'post.published', data: { post: { id: 'p1', text: 'héllo 🎉' } } });
    expect((await POST(signed(body, { contentType: 'text/plain' }))).status).toBe(200);
  });

  it('uses the whole whsec_ secret as the key (not base64-decoded, not stripped)', async () => {
    const ts = nowTs();
    const stripped = digest(published, ts, SECRET.slice('whsec_'.length));
    const decoded = digest(published, ts, Buffer.from(SECRET.slice('whsec_'.length), 'base64').toString('latin1'));
    expect((await POST(signed(published, { timestamp: ts, signature: `sha256=${stripped}` }))).status).toBe(401);
    expect((await POST(signed(published, { timestamp: ts, signature: `sha256=${decoded}` }))).status).toBe(401);
  });

  it('rejects a missing signature', async () => {
    expect((await POST(signed(published, { signature: null }))).status).toBe(401);
  });

  it('rejects an empty signature', async () => {
    expect((await POST(signed(published, { signature: '' }))).status).toBe(401);
  });

  it('rejects a missing timestamp header', async () => {
    const res = await POST(makeRequest(published, { 'ampost-signature': `sha256=${digest(published, nowTs())}` }));
    expect(res.status).toBe(401);
  });

  it.each([
    ['too short', 'sha256=abc123'],
    ['non-hex characters', `sha256=${'z'.repeat(64)}`],
    ['too long', `sha256=${'a'.repeat(66)}`],
    ['prefix only', 'sha256='],
  ])('rejects a malformed signature (%s)', async (_name, signature) => {
    expect((await POST(signed(published, { signature }))).status).toBe(401);
  });

  it('rejects a signature from the wrong secret', async () => {
    const ts = nowTs();
    expect((await POST(signed(published, { timestamp: ts, signature: `sha256=${digest(published, ts, 'whsec_other')}` }))).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const ts = nowTs();
    const res = await POST(makeRequest(published.replace('instagram', 'tiktok'), {
      'ampost-timestamp': ts,
      'ampost-signature': `sha256=${digest(published, ts)}`,
    }));
    expect(res.status).toBe(401);
  });

  it('rejects a timestamp that was not the one signed', async () => {
    const ts = nowTs();
    const res = await POST(signed(published, { timestamp: String(Number(ts) + 1), signature: `sha256=${digest(published, ts)}` }));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a validly signed non-JSON body', async () => {
    expect((await POST(signed('not json'))).status).toBe(400);
  });

  describe('timestamp tolerance', () => {
    const oldTs = String(Math.floor(Date.now() / 1000) - 3600);

    it('accepts old timestamps by default (Hookdeck retries and replays)', async () => {
      expect((await POST(signed(published, { timestamp: oldTs }))).status).toBe(200);
    });

    it('rejects old timestamps when AMPOST_WEBHOOK_TOLERANCE_SECONDS is set', async () => {
      process.env.AMPOST_WEBHOOK_TOLERANCE_SECONDS = '300';
      expect((await POST(signed(published, { timestamp: oldTs }))).status).toBe(401);
    });

    it('accepts fresh timestamps when a tolerance is set', async () => {
      process.env.AMPOST_WEBHOOK_TOLERANCE_SECONDS = '300';
      expect((await POST(signed(published))).status).toBe(200);
    });

    it('treats 0 as off', async () => {
      process.env.AMPOST_WEBHOOK_TOLERANCE_SECONDS = '0';
      expect((await POST(signed(published, { timestamp: oldTs }))).status).toBe(200);
    });
  });
});
