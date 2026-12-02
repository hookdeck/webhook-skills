import crypto from 'crypto';
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/lumos/route';
import { verifyLumosRequest, verifyLumosSignature } from '../lib/verify-lumos';

const SECRET = 'Bearer test_lumos_secret_0123456789';
const SIGNING_SECRET = 'test-signing-secret';

// The example vector printed on Lumos's "Verifying Webhook Signatures" page.
const DOC_HEADER = 'ts=1694184183813,sig:v1=180fd37372087b41e47b7ca2c2ceb04900ed1be602835350383691e85c07e5e2';
const DOC_SECRET = 'webhook-signing-secret';
const DOC_BODY = '{"application":{"app_id":"okta.com","instance_id":"example-instance-id"},"permissions":[{"label":"ExamplePermission","source":"OKTA","type":"GROUP","value":"example-permission"}],"user":{"email":"john.doe@example.com","family_name":"Doe","given_name":"John"}}';

beforeAll(() => {
  process.env.LUMOS_WEBHOOK_SECRET = SECRET;
  process.env.LUMOS_WEBHOOK_SIGNING_SECRET = SIGNING_SECRET;
  delete process.env.LUMOS_WEBHOOK_HEADER; // default: Authorization
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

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

function sign(body: string, ts = Date.now(), secret = SIGNING_SECRET): string {
  const compact = JSON.stringify(JSON.parse(body));
  const sig = crypto.createHmac('sha256', secret).update(`${ts}:${compact}`).digest('hex');
  return `ts=${ts},sig:v1=${sig}`;
}

function makeRequest(
  headers: Record<string, string> = {},
  body: string = JSON.stringify(provisioningPayload()),
  contentType = 'application/json'
): NextRequest {
  return new NextRequest('http://localhost:3000/webhooks/lumos', {
    method: 'POST',
    headers: { 'content-type': contentType, ...headers },
    body,
  });
}

function signed(body: string = JSON.stringify(provisioningPayload()), extra: Record<string, string> = {}) {
  return makeRequest({ Authorization: SECRET, 'X-Lumos-Webhook-Signature': sign(body), ...extra }, body);
}

describe('verifyLumosSignature', () => {
  it("verifies Lumos's documented example vector", () => {
    expect(verifyLumosSignature(DOC_BODY, DOC_HEADER, DOC_SECRET)).toBe(true);
  });

  it('verifies the vector when the body arrives with whitespace', () => {
    expect(verifyLumosSignature(JSON.stringify(JSON.parse(DOC_BODY), null, 2), DOC_HEADER, DOC_SECRET)).toBe(true);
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
    expect(verifyLumosSignature(DOC_BODY, null, DOC_SECRET)).toBe(false);
  });
});

describe('POST /webhooks/lumos', () => {
  it('returns 204 for a signed request with the right header', async () => {
    const res = await POST(signed());
    expect(res.status).toBe(204);
  });

  it('returns 401 when the signature is missing', async () => {
    const res = await POST(makeRequest({ Authorization: SECRET }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the custom header is missing', async () => {
    const body = JSON.stringify(provisioningPayload());
    const res = await POST(makeRequest({ 'X-Lumos-Webhook-Signature': sign(body) }, body));
    expect(res.status).toBe(401);
  });

  it('does not strip a Bearer prefix: the bare token is rejected', async () => {
    const res = await POST(signed(undefined, { Authorization: SECRET.replace('Bearer ', '') }));
    expect(res.status).toBe(401);
  });

  it('rejects everything when no secret is configured', async () => {
    const saved = [process.env.LUMOS_WEBHOOK_SECRET, process.env.LUMOS_WEBHOOK_SIGNING_SECRET];
    delete process.env.LUMOS_WEBHOOK_SECRET;
    delete process.env.LUMOS_WEBHOOK_SIGNING_SECRET;
    const res = await POST(signed());
    expect(res.status).toBe(401);
    [process.env.LUMOS_WEBHOOK_SECRET, process.env.LUMOS_WEBHOOK_SIGNING_SECRET] = saved;
  });

  it('handles a SIEM webhook body', async () => {
    const body = JSON.stringify({ event: { event_type: 'ADMIN_UPDATED_APP_ADMINS', event_hash: 'f9d5af29' } });
    const res = await POST(signed(body));
    expect(res.status).toBe(204);
  });

  it('returns 400 for a non-object JSON body', async () => {
    const res = await POST(signed('[1,2]'));
    expect(res.status).toBe(400);
  });

  it('reads the credential from the configured header', () => {
    const headers = new Headers({ 'X-Api-Key': SECRET });
    expect(verifyLumosRequest(headers, 'X-Api-Key', SECRET)).toBe(true);
    expect(verifyLumosRequest(headers, 'Authorization', SECRET)).toBe(false);
  });
});
