const crypto = require('crypto');
const request = require('supertest');

// Set test environment variables before importing the app
process.env.LUMOS_WEBHOOK_SECRET = 'Bearer test_lumos_secret_0123456789';
process.env.LUMOS_WEBHOOK_SIGNING_SECRET = 'test-signing-secret';
delete process.env.LUMOS_WEBHOOK_HEADER; // default: Authorization

const app = require('../src/index');
const { verifyLumosRequest, verifyLumosSignature } = require('../src/index');

const SECRET = process.env.LUMOS_WEBHOOK_SECRET;
const SIGNING_SECRET = process.env.LUMOS_WEBHOOK_SIGNING_SECRET;

// The example vector printed on Lumos's "Verifying Webhook Signatures" page.
const DOC_HEADER = 'ts=1694184183813,sig:v1=180fd37372087b41e47b7ca2c2ceb04900ed1be602835350383691e85c07e5e2';
const DOC_SECRET = 'webhook-signing-secret';
const DOC_BODY = '{"application":{"app_id":"okta.com","instance_id":"example-instance-id"},"permissions":[{"label":"ExamplePermission","source":"OKTA","type":"GROUP","value":"example-permission"}],"user":{"email":"john.doe@example.com","family_name":"Doe","given_name":"John"}}';

// Shape of the Provisioning Webhooks page's example, with placeholder values.
function provisioningPayload() {
  return {
    application: { app_id: 'demo_app', instance_id: '0ob3ggjlhx892dc4abcde', user_friendly_label: 'Demo App' },
    permissions: [{ label: 'Permission One Label', value: 'Permission One', type: 'PERMISSION', source: 'MANUAL' }],
    target_user: { email: 'user1@example.com', given_name: 'Example', family_name: 'User' },
    access_length: 43189,
    request_comment: 'Give me access!',
    custom_fields: null,
  };
}

function sign(body, ts = Date.now(), secret = SIGNING_SECRET) {
  const compact = JSON.stringify(JSON.parse(body));
  const sig = crypto.createHmac('sha256', secret).update(`${ts}:${compact}`).digest('hex');
  return `ts=${ts},sig:v1=${sig}`;
}

function post(body = JSON.stringify(provisioningPayload()), headers = {}, contentType = 'application/json') {
  return request(app)
    .post('/webhooks/lumos')
    .set('Content-Type', contentType)
    .set(headers)
    .send(body);
}

function signedPost(body = JSON.stringify(provisioningPayload()), extra = {}) {
  return post(body, { Authorization: SECRET, 'X-Lumos-Webhook-Signature': sign(body), ...extra });
}

describe('Lumos webhook endpoint', () => {
  describe('signature verification', () => {
    it("verifies Lumos's documented example vector", () => {
      expect(verifyLumosSignature(DOC_BODY, DOC_HEADER, DOC_SECRET)).toBe(true);
    });

    it('verifies the vector when the body arrives with whitespace', () => {
      const pretty = JSON.stringify(JSON.parse(DOC_BODY), null, 2);
      expect(verifyLumosSignature(pretty, DOC_HEADER, DOC_SECRET)).toBe(true);
    });

    it('rejects a wrong secret or a changed body', () => {
      expect(verifyLumosSignature(DOC_BODY, DOC_HEADER, 'other-secret')).toBe(false);
      expect(verifyLumosSignature(DOC_BODY.replace('Doe', 'Roe'), DOC_HEADER, DOC_SECRET)).toBe(false);
    });

    it('accepts a match on any sig:v1 value', () => {
      const header = DOC_HEADER.replace(',sig:v1=', ',sig:v1=' + '0'.repeat(64) + ',sig:v1=');
      expect(verifyLumosSignature(DOC_BODY, header, DOC_SECRET)).toBe(true);
    });

    it('rejects malformed headers', () => {
      expect(verifyLumosSignature(DOC_BODY, 'sig:v1=abc', DOC_SECRET)).toBe(false);
      expect(verifyLumosSignature(DOC_BODY, 'ts=1694184183813', DOC_SECRET)).toBe(false);
      expect(verifyLumosSignature(DOC_BODY, 'ts=1694184183813,sig:v2=abc', DOC_SECRET)).toBe(false);
      expect(verifyLumosSignature(DOC_BODY, undefined, DOC_SECRET)).toBe(false);
    });

    it('returns 204 for a signed request with the right header', async () => {
      const res = await signedPost();
      expect(res.status).toBe(204);
    });

    it('returns 401 when the signature is missing', async () => {
      const res = await post(undefined, { Authorization: SECRET });
      expect(res.status).toBe(401);
    });

    it('returns 401 when the signature was made with another secret', async () => {
      const body = JSON.stringify(provisioningPayload());
      const res = await post(body, { Authorization: SECRET, 'X-Lumos-Webhook-Signature': sign(body, 1, 'nope') });
      expect(res.status).toBe(401);
    });
  });

  describe('custom header verification', () => {
    it('rejects a missing header even with a valid signature', async () => {
      const body = JSON.stringify(provisioningPayload());
      const res = await post(body, { 'X-Lumos-Webhook-Signature': sign(body) });
      expect(res.status).toBe(401);
    });

    it('does not strip a Bearer prefix: the bare token is rejected', async () => {
      const res = await signedPost(undefined, { Authorization: SECRET.replace('Bearer ', '') });
      expect(res.status).toBe(401);
    });

    it('rejects a value of a different length without throwing', () => {
      expect(verifyLumosRequest({ authorization: 'short' })).toBe(false);
    });

    it('rejects everything when no secret is configured', async () => {
      const saved = [process.env.LUMOS_WEBHOOK_SECRET, process.env.LUMOS_WEBHOOK_SIGNING_SECRET];
      delete process.env.LUMOS_WEBHOOK_SECRET;
      delete process.env.LUMOS_WEBHOOK_SIGNING_SECRET;
      const res = await signedPost();
      expect(res.status).toBe(401);
      [process.env.LUMOS_WEBHOOK_SECRET, process.env.LUMOS_WEBHOOK_SIGNING_SECRET] = saved;
    });

    it('reads the credential from the configured header', () => {
      expect(verifyLumosRequest({ 'x-api-key': SECRET }, 'X-Api-Key', SECRET)).toBe(true);
      expect(verifyLumosRequest({ authorization: SECRET }, 'X-Api-Key', SECRET)).toBe(false);
    });
  });

  describe('body handling', () => {
    it('handles a SIEM webhook body', async () => {
      const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
      const body = JSON.stringify({ event: { event_type: 'ADMIN_UPDATED_APP_ADMINS', event_hash: 'f9d5af29' } });
      const res = await signedPost(body);
      expect(res.status).toBe(204);
      spy.mockRestore();
    });

    it('accepts any content type (raw body)', async () => {
      const body = JSON.stringify(provisioningPayload());
      const res = await post(body, { Authorization: SECRET, 'X-Lumos-Webhook-Signature': sign(body) }, 'text/plain');
      expect(res.status).toBe(204);
    });

    it('returns 401, not 400, for invalid JSON', async () => {
      const res = await post('{not json', { Authorization: SECRET, 'X-Lumos-Webhook-Signature': 'ts=1,sig:v1=00' });
      expect(res.status).toBe(401);
    });

    it('returns 400 for a non-object JSON body', async () => {
      const res = await signedPost('[1,2]');
      expect(res.status).toBe(400);
    });
  });

  it('health check works', async () => {
    const res = await request(app).get('/health');
    expect(res.body).toEqual({ status: 'ok' });
  });
});
