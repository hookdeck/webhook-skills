const request = require('supertest');
const crypto = require('crypto');

// The webhook token Chatwork shows is base64; this one decodes to
// "chatwork-test-webhook-token-0001". The decoded bytes are the HMAC key.
const TOKEN = 'Y2hhdHdvcmstdGVzdC13ZWJob29rLXRva2VuLTAwMDE=';
process.env.CHATWORK_WEBHOOK_SECRET = TOKEN;

const { app, verifyChatworkSignature, decodeChatworkToken } = require('../src/index');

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

/** base64(HMAC-SHA256(base64_decode(token), rawBody)) */
function sign(body, token = TOKEN) {
  return crypto
    .createHmac('sha256', Buffer.from(token, 'base64'))
    .update(Buffer.from(body))
    .digest('base64');
}

function send(body, { signature, contentType = 'application/json', path = '/webhooks/chatwork' } = {}) {
  const req = request(app).post(path).set('Content-Type', contentType);
  const sig = signature === undefined ? sign(body) : signature;
  if (sig !== null) req.set('X-ChatWorkWebhookSignature', sig);
  return req.send(body);
}

describe('verifyChatworkSignature', () => {
  const body = Buffer.from(VECTOR_BODY);

  it('matches the known-answer vector', () => {
    expect(sign(VECTOR_BODY)).toBe(VECTOR_SIGNATURE);
    expect(verifyChatworkSignature(body, VECTOR_SIGNATURE, TOKEN)).toBe(true);
  });

  it('rejects a signature keyed with the undecoded token string', () => {
    const wrong = crypto.createHmac('sha256', TOKEN).update(body).digest('base64');
    expect(wrong).toBe(VECTOR_WRONG_KEY_SIGNATURE);
    expect(verifyChatworkSignature(body, wrong, TOKEN)).toBe(false);
  });

  it('rejects a signature made with another token', () => {
    const other = Buffer.from('another-webhook-token').toString('base64');
    expect(verifyChatworkSignature(body, sign(VECTOR_BODY, other), TOKEN)).toBe(false);
  });

  it('rejects a tampered body', () => {
    const tampered = Buffer.from(VECTOR_BODY.replace('おかず', 'ごはん'));
    expect(verifyChatworkSignature(tampered, VECTOR_SIGNATURE, TOKEN)).toBe(false);
  });

  it('rejects missing signature or token', () => {
    expect(verifyChatworkSignature(body, undefined, TOKEN)).toBe(false);
    expect(verifyChatworkSignature(body, '', TOKEN)).toBe(false);
    expect(verifyChatworkSignature(body, VECTOR_SIGNATURE, undefined)).toBe(false);
    expect(verifyChatworkSignature(body, VECTOR_SIGNATURE, '')).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = VECTOR_SIGNATURE;
    expect(verifyChatworkSignature(body, sig.slice(0, -1), TOKEN)).toBe(false); // short
    expect(verifyChatworkSignature(body, sig.replace(/=$/, ''), TOKEN)).toBe(false); // unpadded
    expect(verifyChatworkSignature(body, sig.slice(0, 43) + '!', TOKEN)).toBe(false);
    expect(verifyChatworkSignature(body, ' ' + sig, TOKEN)).toBe(false); // not trimmed
    expect(verifyChatworkSignature(body, sig + sig, TOKEN)).toBe(false);
    expect(verifyChatworkSignature(body, 'sha256=' + sig, TOKEN)).toBe(false);
    expect(verifyChatworkSignature(body, sig.toLowerCase(), TOKEN)).toBe(false); // case-sensitive
  });
});

describe('decodeChatworkToken', () => {
  it('decodes a base64 token and tolerates a trailing newline', () => {
    expect(decodeChatworkToken(TOKEN).toString()).toBe('chatwork-test-webhook-token-0001');
    expect(decodeChatworkToken(TOKEN + '\n').toString()).toBe('chatwork-test-webhook-token-0001');
  });

  it('rejects missing or invalid tokens', () => {
    expect(decodeChatworkToken(undefined)).toBeNull();
    expect(decodeChatworkToken('')).toBeNull();
    expect(decodeChatworkToken('not base64!')).toBeNull();
    expect(decodeChatworkToken('abc')).toBeNull(); // bad length
  });
});

describe('POST /webhooks/chatwork', () => {
  const body = JSON.stringify(messagePayload);

  it('returns 200 for a valid webhook', async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('accepts the known-answer vector over HTTP', async () => {
    const res = await send(VECTOR_BODY, { signature: VECTOR_SIGNATURE });
    expect(res.status).toBe(200);
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "webhook_event_type": "message_created",  "webhook_event": { "body": "お弁当\\u3001発注" } }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await send(body.replace('567890123', '567890124'), { signature: sign(body) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong token', async () => {
    const other = Buffer.from('another-webhook-token').toString('base64');
    const res = await send(body, { signature: sign(body, other) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await send(body, { signature: 'not-base64' });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature is missing', async () => {
    const res = await send(body, { signature: null });
    expect(res.status).toBe(401);
  });

  it('accepts the chatwork_webhook_signature query parameter when the header is absent', async () => {
    const sig = encodeURIComponent(sign(body));
    const res = await send(body, { signature: null, path: `/webhooks/chatwork?chatwork_webhook_signature=${sig}` });
    expect(res.status).toBe(200);
  });

  it('returns 401 for a wrong query parameter signature', async () => {
    const sig = encodeURIComponent('A'.repeat(43) + '=');
    const res = await send(body, { signature: null, path: `/webhooks/chatwork?chatwork_webhook_signature=${sig}` });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await send('not json');
    expect(res.status).toBe(400);
  });

  it.each(['message_created', 'message_updated', 'mention_to_me', 'something_new'])(
    'acknowledges %s',
    async (type) => {
      const res = await send(JSON.stringify({ ...messagePayload, webhook_event_type: type }));
      expect(res.status).toBe(200);
    }
  );

  describe('without a configured token', () => {
    beforeAll(() => { delete process.env.CHATWORK_WEBHOOK_SECRET; });
    afterAll(() => { process.env.CHATWORK_WEBHOOK_SECRET = TOKEN; });

    it('returns 500', async () => {
      const res = await send(body);
      expect(res.status).toBe(500);
    });
  });
});

describe('GET /health', () => {
  it('returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
