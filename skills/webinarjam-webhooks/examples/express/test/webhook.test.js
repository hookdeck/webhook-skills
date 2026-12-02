const request = require('supertest');

const SECRET = 'Bearer wj_test_3f9a1c7e5b2d4086';

process.env.WEBINARJAM_WEBHOOK_SECRET = SECRET;
delete process.env.WEBINARJAM_WEBHOOK_HEADER; // default: Authorization

const app = require('../src/index');
const { verifyWebinarJamRequest, parseBody } = require('../src/index');

// Test input only: WebinarJam publishes no example body or field names.
const body = JSON.stringify({ test: true });

function post(payload = body, headers = {}, contentType = 'application/json', path = '/webhooks/webinarjam') {
  return request(app)
    .post(path)
    .set('Content-Type', contentType)
    .set(headers)
    .send(body);
}

describe('WebinarJam webhook (Express)', () => {
  beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it('accepts the whole Authorization header value', async () => {
    const res = await post(undefined, { Authorization: SECRET });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('rejects a missing header', async () => {
    expect((await post()).status).toBe(401);
  });

  it('rejects a wrong token', async () => {
    expect((await post(undefined, { Authorization: 'Bearer nope' })).status).toBe(401);
  });

  it('rejects the token without the "Bearer " prefix (whole value is compared)', async () => {
    expect((await post(undefined, { Authorization: SECRET.replace('Bearer ', '') })).status).toBe(401);
  });

  it('rejects a longer value without throwing', async () => {
    expect((await post(undefined, { Authorization: SECRET + 'x' })).status).toBe(401);
  });

  it('accepts any content type, including a body that is not JSON', async () => {
    expect((await post(body, { Authorization: SECRET }, 'text/plain')).status).toBe(200);
    expect((await post('not json', { Authorization: SECRET })).status).toBe(200);
    expect((await post('a=1&b=2', { Authorization: SECRET }, 'application/x-www-form-urlencoded')).status).toBe(200);
  });

  it.each(['registered', 'attended-live', 'attended-replay', 'purchased', 'missed', 'left-early', 'other'])(
    'routes the %s trigger parameter',
    async (trigger) => {
      const res = await post(body, { Authorization: SECRET }, 'application/json', `/webhooks/webinarjam?trigger=${trigger}`);
      expect(res.status).toBe(200);
    }
  );

  it('returns 500 when no secret is configured', async () => {
    delete process.env.WEBINARJAM_WEBHOOK_SECRET;
    try {
      expect((await post(undefined, { Authorization: SECRET })).status).toBe(500);
    } finally {
      process.env.WEBINARJAM_WEBHOOK_SECRET = SECRET;
    }
  });
});

describe('parseBody', () => {
  it('parses form fields, JSON, or keeps the raw text', () => {
    expect(parseBody('a=1&b=2', 'application/x-www-form-urlencoded')).toEqual({ a: '1', b: '2' });
    expect(parseBody('{"a":1}', 'application/json')).toEqual({ a: 1 });
    expect(parseBody('not json', 'text/plain')).toEqual({ raw: 'not json' });
  });
});

describe('verifyWebinarJamRequest', () => {
  it('reads a custom header name, case-insensitively', () => {
    const config = { WEBINARJAM_WEBHOOK_HEADER: 'X-Webinar-Key', WEBINARJAM_WEBHOOK_SECRET: 'abc123' };
    expect(verifyWebinarJamRequest({ 'x-webinar-key': 'abc123' }, config)).toBe(true);
    expect(verifyWebinarJamRequest({ 'x-webinar-key': 'abc124' }, config)).toBe(false);
    expect(verifyWebinarJamRequest({ authorization: 'abc123' }, config)).toBe(false);
  });

  it('never matches when the secret is unset or the header is empty', () => {
    expect(verifyWebinarJamRequest({ authorization: '' }, {})).toBe(false);
    expect(verifyWebinarJamRequest({ authorization: '' }, { WEBINARJAM_WEBHOOK_SECRET: '' })).toBe(false);
  });
});
