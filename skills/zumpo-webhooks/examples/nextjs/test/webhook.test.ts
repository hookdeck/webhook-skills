import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/zumpo/route';
import { processedEvents } from '../lib/zumpo';

// Zumpo secrets look like whsec_ + base64. The native HMAC is keyed with the WHOLE
// string (prefix included, UTF-8 bytes); only the Standard Webhooks signature
// base64-decodes the part after whsec_.
const SECRET = 'whsec_' + Buffer.from('zumpo-test-signing-key-32-bytes!').toString('base64');

beforeAll(() => {
  process.env.ZUMPO_WEBHOOK_SECRET = SECRET;
});

beforeEach(() => processedEvents.clear());

/** Native Zumpo signature: lowercase hex HMAC-SHA256(secret, `${timestamp}.${rawBody}`) */
function signZumpo(rawBody: string, timestamp: number | string, secret = SECRET): string {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
}

/** Standard Webhooks signature (per the spec): v1,base64(HMAC(base64decode(secret sans whsec_), `${id}.${ts}.${body}`)) */
function signStandardWebhooks(rawBody: string, msgId: string, timestamp: number, secret = SECRET): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  return 'v1,' + crypto.createHmac('sha256', key).update(`${msgId}.${timestamp}.${rawBody}`).digest('base64');
}

const now = () => Math.floor(Date.now() / 1000);

function makeEvent(type: string, data: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return { id: `evt_${crypto.randomUUID()}`, type, createdAt: '2026-12-11T09:58:00.000Z', data, ...extra };
}

function headersFor(
  rawBody: string,
  eventId: string,
  { timestamp = now(), secret = SECRET }: { timestamp?: number; secret?: string } = {}
): Record<string, string> {
  return {
    'content-type': 'application/json',
    'user-agent': 'zumpo-webhooks/0',
    'x-zumpo-signature': signZumpo(rawBody, timestamp, secret),
    'x-zumpo-timestamp': String(timestamp),
    'x-zumpo-event-id': eventId,
  };
}

function send(rawBody: string, headers: Record<string, string>) {
  return POST(new NextRequest('http://localhost:3000/webhooks/zumpo', { method: 'POST', headers, body: rawBody }));
}

describe('POST /webhooks/zumpo', () => {
  it.each([
    ['webhook.test', {}],
    ['post.scheduled', { postId: 'post_1', targetIds: ['t1'], scheduledFor: '2027-01-01T09:00:00Z' }],
    ['post.published', { postId: 'post_1', status: 'published' }],
    ['post.partial', { postId: 'post_1', status: 'partial' }],
    ['post.failed', { postId: 'post_1', status: 'failed' }],
    ['post.platform.published', { postId: 'post_1', platform: 'instagram', platformPostId: '1789' }],
    ['post.platform.failed', { postId: 'post_1', platform: 'tiktok', errorCode: 'media_rejected' }],
    ['comment.received', { platform: 'facebook', senderDisplayName: 'Ada', text: 'Nice!', isOwnAccount: false }],
    ['message.received', { platform: 'instagram', text: 'hello' }],
    ['account.connected', { platform: 'linkedin', username: 'acme' }],
    ['account.disconnected', { disconnectionType: 'unintentional', reason: 'token expired' }],
    ['lead.received', {}], // unhandled types are still acknowledged
  ])('accepts a correctly signed %s event', async (type, data) => {
    const event = makeEvent(type, data);
    const body = JSON.stringify(event);
    const res = await send(body, headersFor(body, event.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('accepts sample events flagged test: true and truncated: true', async () => {
    const event = makeEvent('post.published', { postId: 'post_x' }, { test: true, truncated: true });
    const body = JSON.stringify(event);
    expect((await send(body, headersFor(body, event.id))).status).toBe(200);
  });

  it('acknowledges own comments (isOwnAccount: true) without processing them', async () => {
    const event = makeEvent('comment.received', { platformCommentId: 'c1', isOwnAccount: true });
    const body = JSON.stringify(event);
    expect((await send(body, headersFor(body, event.id))).status).toBe(200);
  });

  it.each(['x-zumpo-signature', 'x-zumpo-timestamp'])('returns 400 when %s is missing', async (name) => {
    const event = makeEvent('post.published');
    const body = JSON.stringify(event);
    const headers = headersFor(body, event.id);
    delete headers[name];
    const res = await send(body, headers);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid signature' });
  });

  it('returns 400 for a malformed timestamp', async () => {
    const event = makeEvent('post.published');
    const body = JSON.stringify(event);
    const headers = {
      ...headersFor(body, event.id),
      'x-zumpo-timestamp': 'not-a-number',
      'x-zumpo-signature': signZumpo(body, 'not-a-number'),
    };
    expect((await send(body, headers)).status).toBe(400);
  });

  it('returns 400 for a signature that is not 64 lowercase hex chars (no timingSafeEqual throw)', async () => {
    const event = makeEvent('post.published');
    const body = JSON.stringify(event);
    for (const bad of ['invalid', 'ab', signZumpo(body, now()).toUpperCase()]) {
      const headers = { ...headersFor(body, event.id), 'x-zumpo-signature': bad };
      expect((await send(body, headers)).status).toBe(400);
    }
  });

  it('returns 400 for a signature made with the wrong secret', async () => {
    const event = makeEvent('post.published');
    const body = JSON.stringify(event);
    expect((await send(body, headersFor(body, event.id, { secret: 'whsec_d3Jvbmc=' }))).status).toBe(400);
  });

  it('keys the HMAC with the whole whsec_ string, not a stripped or base64-decoded key', async () => {
    const event = makeEvent('post.published');
    const body = JSON.stringify(event);
    const ts = now();
    const bare = SECRET.slice('whsec_'.length);
    const stripped = crypto.createHmac('sha256', bare).update(`${ts}.${body}`).digest('hex');
    const decoded = crypto.createHmac('sha256', Buffer.from(bare, 'base64')).update(`${ts}.${body}`).digest('hex');

    for (const sig of [stripped, decoded]) {
      const headers = { ...headersFor(body, event.id, { timestamp: ts }), 'x-zumpo-signature': sig };
      expect((await send(body, headers)).status).toBe(400);
    }
  });

  it('returns 400 when the body was altered after signing', async () => {
    const event = makeEvent('post.published', { postId: 'post_1' });
    const body = JSON.stringify(event);
    const headers = headersFor(body, event.id);
    expect((await send(body.replace('post_1', 'post_2'), headers)).status).toBe(400);
  });

  it('rejects timestamps more than 5 minutes in the past AND in the future', async () => {
    const event = makeEvent('post.published');
    const body = JSON.stringify(event);
    for (const ts of [now() - 360, now() + 360]) {
      expect((await send(body, headersFor(body, event.id, { timestamp: ts }))).status).toBe(400);
    }
  });

  it('accepts timestamps inside the 5-minute window on either side', async () => {
    for (const offset of [-240, 240]) {
      const event = makeEvent('post.published');
      const body = JSON.stringify(event);
      expect((await send(body, headersFor(body, event.id, { timestamp: now() + offset }))).status).toBe(200);
    }
  });

  it('returns 400 for correctly signed malformed JSON', async () => {
    const body = 'not json';
    expect((await send(body, headersFor(body, 'evt_1'))).status).toBe(400);
  });

  it('verifies only one signature: a bogus Standard Webhooks header does not fail a valid native one', async () => {
    const event = makeEvent('post.published');
    const body = JSON.stringify(event);
    const ts = now();
    const headers = {
      ...headersFor(body, event.id, { timestamp: ts }),
      'webhook-id': event.id,
      'webhook-timestamp': String(ts),
      'webhook-signature': 'v1,AAAA',
    };
    expect((await send(body, headers)).status).toBe(200);
  });

  it('does not fall back to the Standard Webhooks headers when the native ones are missing', async () => {
    const event = makeEvent('post.published');
    const body = JSON.stringify(event);
    const ts = now();
    const headers = {
      'content-type': 'application/json',
      'webhook-id': event.id,
      'webhook-timestamp': String(ts),
      'webhook-signature': signStandardWebhooks(body, event.id, ts),
    };
    expect((await send(body, headers)).status).toBe(400);
  });

  it('deduplicates retries and redeliveries by event id', async () => {
    const event = makeEvent('post.published');
    const body = JSON.stringify(event);
    const first = await send(body, headersFor(body, event.id));
    // A redelivery carries the same body and event id with a fresh signature timestamp
    const second = await send(body, headersFor(body, event.id, { timestamp: now() + 1 }));
    expect(await first.json()).toEqual({ received: true });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ received: true, duplicate: true });
  });

  it('returns 500 when the secret is not configured', async () => {
    const event = makeEvent('post.published');
    const body = JSON.stringify(event);
    delete process.env.ZUMPO_WEBHOOK_SECRET;
    try {
      expect((await send(body, headersFor(body, event.id))).status).toBe(500);
    } finally {
      process.env.ZUMPO_WEBHOOK_SECRET = SECRET;
    }
  });
});
