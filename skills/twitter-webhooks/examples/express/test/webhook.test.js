const request = require('supertest');
const crypto = require('crypto');

// Set test environment variables before importing app
process.env.TWITTER_CLIENT_SECRET = 'test_client_secret';
process.env.TWITTER_CONSUMER_SECRET = 'test_consumer_secret';

const { app, buildSignature, verifyTwitterSignature, eventTypeOf } = require('../src/index');

const CLIENT_SECRET = process.env.TWITTER_CLIENT_SECRET;
const CONSUMER_SECRET = process.env.TWITTER_CONSUMER_SECRET;
const OAUTH2 = 'x-twitter-webhooks-signature-oauth2';
const LEGACY = 'x-twitter-webhooks-signature';

// X's algorithm: sha256= + base64(HMAC-SHA256(secret, message)).
function sign(message, secret) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(message).digest('base64');
}

const XAA_BODY = JSON.stringify({
  data: {
    event_uuid: '-8917909039855612786',
    created_at: '2026-10-07T19:17:36.304Z',
    filter: { user_id: '1111111111111111111' },
    event_type: 'profile.update.bio',
    tag: 'profile-bio',
    payload: { before: 'Building with the X API', after: 'Building with the X API @XDevelopers' },
  },
});

const AAA_BODY = JSON.stringify({
  for_user_id: '930524282358325248',
  tweet_delete_events: [
    { status: { id: '1045405559317569537', user_id: '930524282358325248' }, timestamp_ms: '1432228155593' },
  ],
});

describe('verifyTwitterSignature', () => {
  const secrets = { clientSecret: CLIENT_SECRET, consumerSecret: CONSUMER_SECRET };

  it('accepts the OAuth2 header keyed with the client secret', () => {
    expect(verifyTwitterSignature(XAA_BODY, { [OAUTH2]: sign(XAA_BODY, CLIENT_SECRET) }, secrets)).toBe(true);
  });

  it('accepts the legacy header keyed with the consumer secret', () => {
    expect(verifyTwitterSignature(AAA_BODY, { [LEGACY]: sign(AAA_BODY, CONSUMER_SECRET) }, secrets)).toBe(true);
  });

  it('accepts a delivery carrying both headers', () => {
    const headers = { [OAUTH2]: sign(XAA_BODY, CLIENT_SECRET), [LEGACY]: sign(XAA_BODY, CONSUMER_SECRET) };
    expect(verifyTwitterSignature(XAA_BODY, headers, secrets)).toBe(true);
  });

  it('rejects the OAuth2 header signed with the consumer secret', () => {
    expect(verifyTwitterSignature(XAA_BODY, { [OAUTH2]: sign(XAA_BODY, CONSUMER_SECRET) }, secrets)).toBe(false);
  });

  it('rejects a legacy header when no consumer secret is configured', () => {
    const headers = { [LEGACY]: sign(AAA_BODY, CONSUMER_SECRET) };
    expect(verifyTwitterSignature(AAA_BODY, headers, { clientSecret: CLIENT_SECRET })).toBe(false);
  });

  it('rejects a tampered body', () => {
    const headers = { [OAUTH2]: sign(XAA_BODY, CLIENT_SECRET) };
    expect(verifyTwitterSignature(XAA_BODY.replace('bio', 'geo'), headers, secrets)).toBe(false);
  });

  it('rejects a request with no signature header', () => {
    expect(verifyTwitterSignature(XAA_BODY, {}, secrets)).toBe(false);
  });
});

describe('eventTypeOf', () => {
  it('reads data.event_type on X Activity API payloads', () => {
    expect(eventTypeOf(JSON.parse(XAA_BODY))).toBe('profile.update.bio');
  });

  it('reads the activity key on Account Activity API payloads', () => {
    expect(eventTypeOf(JSON.parse(AAA_BODY))).toBe('tweet_delete_events');
  });
});

describe('GET /webhooks/twitter (CRC)', () => {
  it('answers with a response_token keyed with the client secret', async () => {
    const res = await request(app).get('/webhooks/twitter').query({ crc_token: 'challenge_string' });
    expect(res.status).toBe(200);
    expect(res.body.response_token).toBe(sign('challenge_string', CLIENT_SECRET));
    expect(buildSignature('challenge_string', CLIENT_SECRET)).toBe(res.body.response_token);
  });

  it('returns 400 when crc_token is missing', async () => {
    const res = await request(app).get('/webhooks/twitter');
    expect(res.status).toBe(400);
  });
});

describe('POST /webhooks/twitter', () => {
  it('returns 401 when the signature is missing', async () => {
    const res = await request(app).post('/webhooks/twitter').set('Content-Type', 'application/json').send(XAA_BODY);
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature is invalid', async () => {
    const res = await request(app)
      .post('/webhooks/twitter')
      .set('Content-Type', 'application/json')
      .set(OAUTH2, 'sha256=invalid')
      .send(XAA_BODY);
    expect(res.status).toBe(401);
  });

  it('returns 200 for a signed X Activity API event', async () => {
    const res = await request(app)
      .post('/webhooks/twitter')
      .set('Content-Type', 'application/json')
      .set(OAUTH2, sign(XAA_BODY, CLIENT_SECRET))
      .send(XAA_BODY);
    expect(res.status).toBe(200);
    expect(res.text).toBe('OK');
  });

  it('returns 200 for a signed Account Activity API payload', async () => {
    const res = await request(app)
      .post('/webhooks/twitter')
      .set('Content-Type', 'application/json')
      .set(LEGACY, sign(AAA_BODY, CONSUMER_SECRET))
      .send(AAA_BODY);
    expect(res.status).toBe(200);
  });
});

describe('GET /health', () => {
  it('returns health status', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
