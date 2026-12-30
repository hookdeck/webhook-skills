import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { readEvent, type ZernioPayload } from '../lib/event';
import { verifyZernioWebhook } from '../lib/verify';
import { POST } from '../app/webhooks/zernio/route';

type Fields = Record<string, unknown>;

const SECRET = 'whsec_MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';
const EVENT_UUID = '3f0c1c2e-6c4a-4d3e-9b1f-2a7d8e9f0a1b';
const V2_EVENT_ID = 'evt_3f0c1c2e6c4a4d3e9b1f2a7d8e9f0a1b';

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Sign a body as Zernio signs v2 webhooks. `key` is the decoded key of the secret. */
function v2Headers(
  body: string,
  { key = Buffer.from(SECRET.slice(6), 'base64'), id = V2_EVENT_ID, timestamp = nowSeconds() }: { key?: string | Buffer; id?: string; timestamp?: number } = {}
): Record<string, string> {
  const signature = crypto.createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
  return {
    'webhook-id': id,
    'webhook-timestamp': String(timestamp),
    'webhook-signature': `v1,${signature}`,
  };
}

/** Sign a body as Zernio signs v1 webhooks: the whole secret is the key, as text. */
function v1Headers(body: string, secret = SECRET, header = 'x-zernio-signature'): Record<string, string> {
  return { [header]: crypto.createHmac('sha256', secret).update(body).digest('hex') };
}

const failedLeg = { id: 'leg1', platform: 'instagram', accountId: 'a1', platformPostUrl: null, error: { message: 'Bad media', category: 'user_content', source: 'user' } };
const publishedLeg = { id: 'leg2', platform: 'tiktok', accountId: 'a2', platformPostUrl: 'https://tiktok.com/x', error: null };
const v2Post = { id: 'p1', scheduledFor: '2027-01-01T17:00:00.000Z', platforms: [failedLeg, publishedLeg] };
const v2Account = { id: 'a1', platform: 'instagram', username: 'acme' };

const v1Post = {
  id: 'p1',
  scheduledFor: '2027-01-01T17:00:00.000Z',
  platforms: [
    { platform: 'instagram', accountId: 'a1', error: 'Bad media', errorCategory: 'user_content' },
    { platform: 'tiktok', accountId: 'a2', publishedUrl: 'https://tiktok.com/x' },
  ],
};
const v1Account = { accountId: 'a1', platform: 'instagram', username: 'acme' };

const v2Payload = (type: string, data: Fields, extra: Fields = {}) =>
  ({ id: V2_EVENT_ID, type, apiVersion: 2, createdAt: '2027-01-01T17:00:00.000Z', data, ...extra }) as unknown as ZernioPayload;
const v1Payload = (event: string, fields: Fields) =>
  ({ id: EVENT_UUID, event, timestamp: '2027-01-01T17:00:00.000Z', ...fields }) as unknown as ZernioPayload;

const FAILED = { platform: 'instagram', accountId: 'a1', error: 'Bad media', errorCategory: 'user_content' };
const PUBLISHED = { platform: 'tiktok', accountId: 'a2', url: 'https://tiktok.com/x' };
const WHOLE_POST = { objectId: 'p1', scheduledFor: '2027-01-01T17:00:00.000Z', targets: [FAILED, PUBLISHED] };

/** The same event in both formats: [event, v2 data, v1 fields, what readEvent returns] */
const EVENTS: [string, Fields, Fields, Fields][] = [
  ['post.scheduled', { object: v2Post }, { post: v1Post }, WHOLE_POST],
  ['post.published', { object: v2Post }, { post: v1Post }, WHOLE_POST],
  ['post.partial', { object: v2Post }, { post: v1Post }, WHOLE_POST],
  ['post.failed', { object: v2Post }, { post: v1Post }, WHOLE_POST],
  [
    'post.platform.published',
    { object: v2Post, legId: 'leg2' },
    { post: v1Post, platform: { name: 'tiktok', publishedUrl: 'https://tiktok.com/x' }, account: { accountId: 'a2' } },
    { objectId: 'p1', accountId: 'a2', targets: [PUBLISHED] },
  ],
  [
    'post.platform.failed',
    { object: v2Post, legId: 'leg1' },
    { post: v1Post, platform: { name: 'instagram', error: 'Bad media', errorCategory: 'user_content' }, account: v1Account },
    { objectId: 'p1', accountId: 'a1', targets: [FAILED] },
  ],
  [
    'post.tiktok.url_resolved',
    { object: v2Post, legId: 'leg2' },
    { post: v1Post, platform: { name: 'tiktok', publishedUrl: 'https://tiktok.com/x' }, account: { accountId: 'a2' } },
    { objectId: 'p1', accountId: 'a2', targets: [PUBLISHED] },
  ],
  [
    'message.received',
    { object: { id: 'm1', platform: 'instagram', accountId: 'a1', message: 'hi' } },
    { message: { id: 'm1', platform: 'instagram', text: 'hi' }, account: v1Account },
    { accountId: 'a1', platform: 'instagram', text: 'hi' },
  ],
  [
    'comment.received',
    { object: { id: 'a1:post9:c1', platform: 'instagram', message: 'nice' } },
    { comment: { id: 'c1', platform: 'instagram', text: 'nice' }, post: { id: 'p1' }, account: v1Account },
    { accountId: 'a1', platform: 'instagram', text: 'nice' },
  ],
  [
    'account.connected',
    { object: v2Account },
    { account: v1Account },
    { accountId: 'a1', platform: 'instagram', username: 'acme' },
  ],
  [
    'account.disconnected',
    { object: v2Account, reason: { type: 'unintentional', message: 'token expired' } },
    { account: { ...v1Account, disconnectionType: 'unintentional', reason: 'token expired' } },
    { accountId: 'a1', reason: { type: 'unintentional', message: 'token expired' } },
  ],
  ['webhook.test', { object: { id: 'w1', name: 'Production' } }, { message: 'This is a test webhook from Zernio' }, { targets: [] }],
  // not handled by the switch; `platform` is a string here
  ['managed_ads.account.ready', { object: { id: 'x1' } }, { platform: 'googleads' }, { targets: [] }],
  // `platforms` is a list of names here
  ['creator_campaign.closed', { object: { id: 'x2', platforms: ['tiktok'] } }, {}, { targets: [] }],
];

/** What the handler prints for each event */
const LOGS: Record<string, string> = {
  'webhook.test': 'Test event received',
  'post.scheduled': 'Post p1 scheduled for 2027-01-01T17:00:00.000Z',
  'post.published': 'Post p1 published',
  'post.partial': 'Post p1 published on some platforms only',
  'post.failed': 'Post p1 failed on every platform',
  'post.platform.published': 'Post p1 published on tiktok',
  'post.platform.failed': 'Post p1 failed on instagram: Bad media',
  'post.tiktok.url_resolved': 'Unhandled event: post.tiktok.url_resolved',
  'message.received': 'Message on instagram: hi',
  'comment.received': 'Comment received on account a1: nice',
  'account.connected': 'Account connected: instagram @acme',
  'account.disconnected': 'Account disconnected (unintentional): token expired',
  'managed_ads.account.ready': 'Unhandled event: managed_ads.account.ready',
  'creator_campaign.closed': 'Unhandled event: creator_campaign.closed',
};

beforeAll(() => {
  process.env.ZERNIO_WEBHOOK_SECRET = SECRET;
});

const verify = (body: string, headers: Record<string, string>, secret: string | undefined) =>
  verifyZernioWebhook(body, new Headers(headers), secret);

const post = (body: string, headers: Record<string, string>) =>
  POST(
    new NextRequest('http://localhost:3000/webhooks/zernio', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    })
  );

describe('verifyZernioWebhook', () => {
  describe('v2 webhooks', () => {
    // Known answers made with Zernio's own signer, so the tests do not only check themselves
    const body = `{"id":"${V2_EVENT_ID}","type":"post.published","apiVersion":2}`;
    const known = (signature: string): Record<string, string> => ({ 'webhook-id': V2_EVENT_ID, 'webhook-timestamp': '1798822800', 'webhook-signature': signature });
    const signed = known('v1,ZF4st4gH/Xp0bxf5kBGRx8dfYzkhp+pKm24r5i/ou3M=');

    it('accepts a signature made with a generated whsec_ secret', () => {
      expect(verify(body, signed, SECRET)).toBe(true);
    });

    it('accepts a signature made with a secret of your own', () => {
      expect(verify(body, known('v1,y2aDP7pZWV88rkUoaM5/OO/CvhLTd4VG7s0/knzE7aI='), 'my-own-secret')).toBe(true);
    });

    it('uses a whsec_ secret that is not base64 as text', () => {
      const secret = 'whsec_not base64!';
      expect(verify(body, v2Headers(body, { key: secret }), secret)).toBe(true);
    });

    it('accepts any matching entry of the signature header', () => {
      const headers = known(`v1,${'A'.repeat(43)}= ${signed['webhook-signature']}`);
      expect(verify(body, headers, SECRET)).toBe(true);
    });

    it('rejects a key that is the whole whsec_ text', () => {
      expect(verify(body, v2Headers(body, { key: SECRET }), SECRET)).toBe(false);
    });

    it.each<[string, string, Record<string, string>, string | undefined]>([
      ['another body', `${body} `, signed, SECRET],
      ['another id', body, { ...signed, 'webhook-id': 'evt_other' }, SECRET],
      ['another timestamp', body, { ...signed, 'webhook-timestamp': '1798822801' }, SECRET],
      ['another secret', body, signed, 'whsec_AAAA'],
      ['a missing secret', body, signed, undefined],
      ['a secret with no key', body, v2Headers(body, { key: '' }), 'whsec_'],
      ['a signature with no version', body, known(signed['webhook-signature'].slice(3)), SECRET],
      ['a missing id', body, { 'webhook-timestamp': '1798822800', 'webhook-signature': signed['webhook-signature'] }, SECRET],
    ])('rejects %s', (_, rawBody, headers, secret) => {
      expect(verify(rawBody, headers, secret)).toBe(false);
    });
  });

  describe('v1 webhooks', () => {
    it.each(['x-zernio-signature', 'x-late-signature'])('accepts a valid %s', (header) => {
      expect(verify('{"a":1}', v1Headers('{"a":1}', 'my-own-secret', header), 'my-own-secret')).toBe(true);
    });

    it('accepts a signature made by Zernio', () => {
      const body = '{"id":"3f0c1c2e-6c4a-4d3e-9b1f-2a7d8e9f0a1b","event":"post.published"}';
      const headers = { 'x-zernio-signature': '0a8de716ae97ae10f0d19ddfba9d4addf03441b28204298e5d17a5a43f577613' };
      expect(verify(body, headers, 'my-own-secret')).toBe(true);
    });

    it('uses a whsec_ secret as text', () => {
      expect(verify('{"a":1}', v1Headers('{"a":1}', SECRET), SECRET)).toBe(true);
    });

    it.each<[string, string, Record<string, string>, string | undefined]>([
      ['an invalid signature', '{"a":1}', { 'x-zernio-signature': 'invalid' }, SECRET],
      ['a same-length wrong signature', '{"a":1}', { 'x-zernio-signature': 'a'.repeat(64) }, SECRET],
      ['another body', '{"a":2}', v1Headers('{"a":1}'), SECRET],
      ['a missing signature', '{"a":1}', {}, SECRET],
      ['a missing secret', '{"a":1}', v1Headers('{"a":1}'), undefined],
    ])('rejects %s', (_, rawBody, headers, secret) => {
      expect(verify(rawBody, headers, secret)).toBe(false);
    });
  });
});

describe('readEvent', () => {
  it.each(EVENTS)('reads %s from both formats', (type, data, fields, expected) => {
    expect(readEvent(v2Payload(type, data))).toMatchObject({ type, id: V2_EVENT_ID, truncated: false, ...expected });
    expect(readEvent(v1Payload(type, fields))).toMatchObject({ type, id: EVENT_UUID, truncated: false, ...expected });
  });

  it('reads the account of an event that names it beside the resource', () => {
    const data = { object: { id: 'x1' }, accountId: 'a1' };
    expect(readEvent(v2Payload('ad.status_changed', data))).toMatchObject({ accountId: 'a1' });
  });

  it('says when the payload was shortened', () => {
    const data = { object: { id: 'p1', type: 'post' } };
    expect(readEvent(v2Payload('post.published', data, { dataTruncated: true }))).toMatchObject({ truncated: true, objectId: 'p1' });
    expect(readEvent(v1Payload('post.published', { post: v1Post, truncated: true }))).toMatchObject({ truncated: true });
  });
});

describe('POST /webhooks/zernio', () => {
  afterEach(() => {
    delete process.env.ZERNIO_WEBHOOK_TOLERANCE_SECONDS;
  });

  it('returns 401 for a missing signature', async () => {
    const response = await post('{}', {});
    expect(response.status).toBe(401);
  });

  it.each([
    ['v2', v2Headers('{}', { key: 'wrong_secret' })],
    ['v1', v1Headers('{}', 'wrong_secret')],
  ])('returns 400 for a %s signature made with another secret', async (_, headers) => {
    const response = await post('{}', headers);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid signature' });
  });

  it.each(EVENTS)('handles %s in both formats', async (type, data, fields) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const id = `evt_${crypto.randomUUID()}`;
    const v2Body = JSON.stringify({ ...v2Payload(type, data), id });
    const v1Body = JSON.stringify({ ...v1Payload(type, fields), id: crypto.randomUUID() });

    for (const response of [await post(v2Body, v2Headers(v2Body, { id })), await post(v1Body, v1Headers(v1Body))]) {
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ received: true });
    }
    expect(log.mock.calls.filter(([line]) => line === LOGS[type])).toHaveLength(2);
    log.mockRestore();
  });

  it('accepts a body larger than 100 KB and refuses an empty one', async () => {
    const body = JSON.stringify({ ...v2Payload('message.received', { object: { id: 'm1', message: 'x'.repeat(200_000) } }), id: 'evt_large' });
    expect((await post(body, v2Headers(body))).status).toBe(200);
    expect((await post('', { 'x-zernio-signature': 'x' })).status).toBe(400);
  });

  it('verifies the raw bytes of a body with non-ASCII text', async () => {
    const body = '{ "id": "evt_0", "type": "comment.received", "apiVersion": 2, "data": { "object": { "id": "a1:p:c", "message": "¡Qué bien! 🎉" } } }';
    expect((await post(body, v2Headers(body))).status).toBe(200);
  });

  it('handles an event once when a v1 and a v2 webhook both deliver it', async () => {
    const v2Body = JSON.stringify(v2Payload('post.published', { object: v2Post }));
    const v1Body = JSON.stringify(v1Payload('post.published', { post: v1Post }));

    await post(v2Body, v2Headers(v2Body));
    const retry = await post(v2Body, v2Headers(v2Body, { timestamp: nowSeconds() + 10 }));
    const otherFormat = await post(v1Body, v1Headers(v1Body));

    for (const response of [retry, otherFormat]) {
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ received: true, duplicate: true });
    }
  });

  it('returns 400 for malformed JSON that is correctly signed', async () => {
    expect((await post('not json', v2Headers('not json'))).status).toBe(400);
    expect((await post('not json', v1Headers('not json'))).status).toBe(400);
  });

  it('checks the timestamp only when a tolerance is set', async () => {
    const send = (id: string, timestamp: number) => {
      const body = JSON.stringify({ ...v2Payload('webhook.test', { object: { id: 'w1' } }), id });
      return post(body, v2Headers(body, { id, timestamp }));
    };

    expect((await send('evt_1', nowSeconds() - 3600)).status).toBe(200);

    process.env.ZERNIO_WEBHOOK_TOLERANCE_SECONDS = '300';
    expect((await send('evt_2', nowSeconds() - 3600)).status).toBe(400);
    expect((await send('evt_3', nowSeconds() + 3600)).status).toBe(400);
    expect((await send('evt_4', nowSeconds() - 60)).status).toBe(200);
  });

  it('ignores the tolerance for v1 webhooks, which send no timestamp', async () => {
    process.env.ZERNIO_WEBHOOK_TOLERANCE_SECONDS = '300';
    const body = JSON.stringify({ ...v1Payload('webhook.test', { message: 'hi' }), id: crypto.randomUUID() });
    expect((await post(body, v1Headers(body))).status).toBe(200);
  });
});
