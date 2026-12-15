import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// The webhook token Chatwork shows is base64; this one decodes to
// "chatwork-test-webhook-token-0001". The decoded bytes are the HMAC key.
const TOKEN = 'Y2hhdHdvcmstdGVzdC13ZWJob29rLXRva2VuLTAwMDE=';
process.env.CHATWORK_WEBHOOK_SECRET = TOKEN;

import { POST, verifyChatworkSignature, decodeChatworkToken } from '../app/webhooks/chatwork/route';

// Known-answer vector (computed with openssl, not published by Chatwork):
// compact JSON of Chatwork's mention_to_me doc example, UTF-8.
const VECTOR_BODY = '{"webhook_setting_id":"12345","webhook_event_type":"mention_to_me","webhook_event_time":1498028130,"webhook_event":{"from_account_id":123456,"to_account_id":1484814,"room_id":567890123,"message_id":"789012345","body":"[To:1484814]おかずはなんですか？","send_time":1498028125,"update_time":0}}';
const VECTOR_SIGNATURE = 'oCrvCvDGeT6RyS2dRN4puorw4kFFTdiFHbYlYwVhxxw=';
// What you get if you (wrongly) key with the token string instead of its decoded bytes
const VECTOR_WRONG_KEY_SIGNATURE = 'RcAJA70FSS9E9esT9d5jm4gia6IX0y7tNcHQFB+HDpI=';

// message_created doc example
const messagePayload = {
  webhook_setting_id: '12345',
  webhook_event_type: 'message_created',
  webhook_event_time: 1498028130,
  webhook_event: {
    message_id: '789012345',
    room_id: 567890123,
    account_id: 1484814,
    body: 'お客様とのランチミーティング用のお弁当、発注完了しました。',
    send_time: 1498028120,
    update_time: 0,
  },
};
const body = JSON.stringify(messagePayload);

/** base64(HMAC-SHA256(base64_decode(token), rawBody)) */
function sign(rawBody: string, token = TOKEN): string {
  return crypto
    .createHmac('sha256', Buffer.from(token, 'base64'))
    .update(Buffer.from(rawBody))
    .digest('base64');
}

function makeRequest(
  rawBody: string,
  opts: { signature?: string | null; query?: string } = {}
): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const signature = opts.signature === undefined ? sign(rawBody) : opts.signature;
  if (signature !== null) headers['x-chatworkwebhooksignature'] = signature;
  const url = 'http://localhost:3000/webhooks/chatwork' + (opts.query ?? '');
  return new NextRequest(url, { method: 'POST', headers, body: rawBody });
}

describe('verifyChatworkSignature', () => {
  const raw = Buffer.from(VECTOR_BODY);

  it('matches the known-answer vector', () => {
    expect(sign(VECTOR_BODY)).toBe(VECTOR_SIGNATURE);
    expect(verifyChatworkSignature(raw, VECTOR_SIGNATURE, TOKEN)).toBe(true);
  });

  it('rejects a signature keyed with the undecoded token string', () => {
    const wrong = crypto.createHmac('sha256', TOKEN).update(raw).digest('base64');
    expect(wrong).toBe(VECTOR_WRONG_KEY_SIGNATURE);
    expect(verifyChatworkSignature(raw, wrong, TOKEN)).toBe(false);
  });

  it('rejects another token or a tampered body', () => {
    const other = Buffer.from('another-webhook-token').toString('base64');
    expect(verifyChatworkSignature(raw, sign(VECTOR_BODY, other), TOKEN)).toBe(false);
    const tampered = Buffer.from(VECTOR_BODY.replace('おかず', 'ごはん'));
    expect(verifyChatworkSignature(tampered, VECTOR_SIGNATURE, TOKEN)).toBe(false);
  });

  it('rejects missing values', () => {
    expect(verifyChatworkSignature(raw, null, TOKEN)).toBe(false);
    expect(verifyChatworkSignature(raw, '', TOKEN)).toBe(false);
    expect(verifyChatworkSignature(raw, VECTOR_SIGNATURE, undefined)).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = VECTOR_SIGNATURE;
    expect(verifyChatworkSignature(raw, sig.slice(0, -1), TOKEN)).toBe(false);
    expect(verifyChatworkSignature(raw, sig.replace(/=$/, ''), TOKEN)).toBe(false);
    expect(verifyChatworkSignature(raw, sig.slice(0, 43) + '!', TOKEN)).toBe(false);
    expect(verifyChatworkSignature(raw, ' ' + sig, TOKEN)).toBe(false);
    expect(verifyChatworkSignature(raw, sig + sig, TOKEN)).toBe(false);
    expect(verifyChatworkSignature(raw, 'sha256=' + sig, TOKEN)).toBe(false);
    expect(verifyChatworkSignature(raw, sig.toLowerCase(), TOKEN)).toBe(false);
  });
});

describe('decodeChatworkToken', () => {
  it('decodes a base64 token and tolerates a trailing newline', () => {
    expect(decodeChatworkToken(TOKEN)?.toString()).toBe('chatwork-test-webhook-token-0001');
    expect(decodeChatworkToken(TOKEN + '\n')?.toString()).toBe('chatwork-test-webhook-token-0001');
  });

  it('rejects missing or invalid tokens', () => {
    expect(decodeChatworkToken(undefined)).toBeNull();
    expect(decodeChatworkToken('')).toBeNull();
    expect(decodeChatworkToken('not base64!')).toBeNull();
    expect(decodeChatworkToken('abc')).toBeNull();
  });
});

describe('POST /webhooks/chatwork', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('accepts the known-answer vector over HTTP', async () => {
    const res = await POST(makeRequest(VECTOR_BODY, { signature: VECTOR_SIGNATURE }));
    expect(res.status).toBe(200);
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "webhook_event_type": "message_created",  "webhook_event": { "body": "お弁当\\u3001発注" } }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await POST(makeRequest(body.replace('567890123', '567890124'), { signature: sign(body) }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong token', async () => {
    const other = Buffer.from('another-webhook-token').toString('base64');
    const res = await POST(makeRequest(body, { signature: sign(body, other) }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await POST(makeRequest(body, { signature: 'not-base64' }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature is missing', async () => {
    const res = await POST(makeRequest(body, { signature: null }));
    expect(res.status).toBe(401);
  });

  it('accepts the chatwork_webhook_signature query parameter when the header is absent', async () => {
    const query = '?chatwork_webhook_signature=' + encodeURIComponent(sign(body));
    const res = await POST(makeRequest(body, { signature: null, query }));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a wrong query parameter signature', async () => {
    const query = '?chatwork_webhook_signature=' + encodeURIComponent('A'.repeat(43) + '=');
    const res = await POST(makeRequest(body, { signature: null, query }));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
  });

  it.each(['message_created', 'message_updated', 'mention_to_me', 'something_new'])(
    'acknowledges %s',
    async (type) => {
      const res = await POST(makeRequest(JSON.stringify({ ...messagePayload, webhook_event_type: type })));
      expect(res.status).toBe(200);
    }
  );

  describe('without a configured token', () => {
    beforeAll(() => { delete process.env.CHATWORK_WEBHOOK_SECRET; });
    afterAll(() => { process.env.CHATWORK_WEBHOOK_SECRET = TOKEN; });

    it('returns 500', async () => {
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(500);
    });
  });
});
