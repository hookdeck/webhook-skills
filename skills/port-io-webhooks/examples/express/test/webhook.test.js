const request = require('supertest');
const crypto = require('crypto');

// Set test environment variables before importing app.
// Port signs with the organization's client secret (used as UTF-8, no decoding).
process.env.PORT_IO_WEBHOOK_SECRET = 'test_port_client_secret';
delete process.env.PORT_IO_WEBHOOK_TOLERANCE_SECONDS;

const { app, verifyPortSignature, isTimestampFresh, getPortEventType } = require('../src/index');

const secret = process.env.PORT_IO_WEBHOOK_SECRET;

// Self-service action run with Port's default body mapping:
// { "{{ spreadValue() }}": "{{ .inputs }}", "port_context": { "runId": "{{ .run.id }}", ... } }
const actionPayload = {
  service_name: 'payments-api',
  language: 'Python',
  port_context: { runId: 'r_Q0YotCZMKxDLdlaU', action: 'scaffold_microservice' },
};

const entityAfter = {
  identifier: 'example-service-identifier',
  title: 'Example service renamed',
  blueprint: 'service',
  team: ['Rocket'],
  properties: { language: 'Python', repo: 'https://github.com/some-org/example-service' },
  relations: {},
};
const entityBefore = { ...entityAfter, title: 'Example service', properties: { ...entityAfter.properties, language: 'TypeScript' } };

// Automation with { "port_context": { "runId": "{{ .run.id }}" }, "event": "{{ .event }}" }
function automationPayload(resourceType, action, before, after) {
  return {
    port_context: { runId: 'r_k86OUzq80jRlxFV0' },
    event: {
      action,
      resourceType,
      trigger: {
        by: { orgId: 'org_XXXXXXXXXXXXXXXX', userId: 'auth0|xxxxxxxxxxxxxxxxxxxxxxxx' },
        origin: 'UI',
        at: '2024-06-09T12:28:18.477Z',
      },
      context: resourceType === 'entity'
        ? { blueprintIdentifier: 'service', entityIdentifier: entityAfter.identifier, propertyIdentifier: null }
        : { action: { identifier: 'scaffold_microservice', title: 'Scaffold a microservice' } },
      diff: { before, after },
    },
  };
}

const runAfter = {
  id: 'r_Q0YotCZMKxDLdlaU',
  status: 'IN_PROGRESS',
  action: { identifier: 'scaffold_microservice', title: 'Scaffold a microservice' },
  source: 'UI',
  properties: {},
};

const entityUpdated = automationPayload('entity', 'UPDATE', entityBefore, entityAfter);
const entityCreated = automationPayload('entity', 'CREATE', null, entityAfter);
const entityDeleted = automationPayload('entity', 'DELETE', entityBefore, null);
const runCreated = automationPayload('run', 'CREATE', null, runAfter);
const runUpdated = automationPayload('run', 'UPDATE', runAfter, { ...runAfter, status: 'SUCCESS' });

/** 'v1,' + base64(HMAC-SHA256(secret, `${timestamp}.${rawBody}`)) */
function sign(body, timestamp, key = secret) {
  const digest = crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), Buffer.from(body)]))
    .digest('base64');
  return `v1,${digest}`;
}

function nowSeconds() {
  return String(Math.floor(Date.now() / 1000));
}

function send(body, { timestamp = nowSeconds(), signature, contentType = 'application/json' } = {}) {
  const req = request(app).post('/webhooks/port-io').set('Content-Type', contentType);
  if (signature !== null) req.set('x-port-signature', signature ?? sign(body, timestamp ?? ''));
  if (timestamp !== null) req.set('x-port-timestamp', timestamp);
  return req.send(body);
}

describe('verifyPortSignature', () => {
  const ts = '1718000000';
  const body = Buffer.from(JSON.stringify(entityUpdated));

  it('accepts a valid signature', () => {
    expect(verifyPortSignature(body, sign(body, ts), ts, secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifyPortSignature(body, sign(body, ts, 'other_secret'), ts, secret)).toBe(false);
  });

  it('rejects a different timestamp', () => {
    expect(verifyPortSignature(body, sign(body, ts), '1718000001', secret)).toBe(false);
  });

  it('rejects a tampered body', () => {
    expect(verifyPortSignature(Buffer.from('{}'), sign(body, ts), ts, secret)).toBe(false);
  });

  it('rejects missing signature, timestamp or secret', () => {
    const sig = sign(body, ts);
    expect(verifyPortSignature(body, undefined, ts, secret)).toBe(false);
    expect(verifyPortSignature(body, '', ts, secret)).toBe(false);
    expect(verifyPortSignature(body, sig, undefined, secret)).toBe(false);
    expect(verifyPortSignature(body, sig, '', secret)).toBe(false);
    expect(verifyPortSignature(body, sig, ts, undefined)).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    const digest = sig.slice(3);
    expect(verifyPortSignature(body, digest, ts, secret)).toBe(false); // no v1, prefix
    expect(verifyPortSignature(body, `v2,${digest}`, ts, secret)).toBe(false); // other version
    expect(verifyPortSignature(body, `v1=${digest}`, ts, secret)).toBe(false); // wrong separator
    expect(verifyPortSignature(body, sig.slice(0, -1), ts, secret)).toBe(false); // short
    expect(verifyPortSignature(body, sig.replace(/=$/, ''), ts, secret)).toBe(false); // unpadded
    expect(verifyPortSignature(body, `${sig.slice(0, -2)}!=`, ts, secret)).toBe(false); // bad alphabet
    expect(verifyPortSignature(body, `${sig} ${sig}`, ts, secret)).toBe(false); // list-like
    expect(verifyPortSignature(body, ` ${sig}`, ts, secret)).toBe(false); // whitespace
  });

  it('compares base64 case-sensitively', () => {
    const sig = sign(body, ts);
    expect(verifyPortSignature(body, `v1,${sig.slice(3).toLowerCase()}`, ts, secret)).toBe(false);
  });
});

describe('isTimestampFresh', () => {
  const now = 1718000000;

  it('is off by default', () => {
    expect(isTimestampFresh('1', undefined, now)).toBe(true);
    expect(isTimestampFresh('1', 0, now)).toBe(true);
    expect(isTimestampFresh('1', NaN, now)).toBe(true);
  });

  it('uses seconds when enabled', () => {
    expect(isTimestampFresh(String(now - 299), 300, now)).toBe(true);
    expect(isTimestampFresh(String(now - 301), 300, now)).toBe(false);
    expect(isTimestampFresh(String(now + 301), 300, now)).toBe(false);
    expect(isTimestampFresh('not-a-number', 300, now)).toBe(false);
  });
});

describe('getPortEventType', () => {
  it('derives automation trigger types from resourceType and diff', () => {
    expect(getPortEventType(entityCreated)).toBe('ENTITY_CREATED');
    expect(getPortEventType(entityUpdated)).toBe('ENTITY_UPDATED');
    expect(getPortEventType(entityDeleted)).toBe('ENTITY_DELETED');
    expect(getPortEventType(runCreated)).toBe('RUN_CREATED');
    expect(getPortEventType(runUpdated)).toBe('RUN_UPDATED');
  });

  it('treats bodies without an event object as self-service action runs', () => {
    expect(getPortEventType(actionPayload)).toBe('SELF_SERVICE_ACTION');
  });
});

describe('POST /webhooks/port-io', () => {
  const body = JSON.stringify(entityUpdated);

  it('returns 200 for a valid webhook', async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
  });

  it('verifies the raw bytes whatever the content type', async () => {
    const res = await send(body, { contentType: 'text/plain' });
    expect(res.status).toBe(200);
  });

  it('verifies bodies whose whitespace and non-ASCII bytes would not survive re-serialization', async () => {
    const raw = '{ "service_name": "payments-api",  "owner": "Zoë", "port_context": { "runId": "r_Q0YotCZMKxDLdlaU" } }';
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await send(body, { timestamp: '1718000000' });
    expect(res.status).toBe(200);
  });

  it('returns 401 for an invalid signature', async () => {
    const res = await send(body, { signature: `v1,${'A'.repeat(43)}=` });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const ts = nowSeconds();
    const res = await send(body, { timestamp: ts, signature: sign(body, ts, 'wrong_secret') });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a tampered body', async () => {
    const ts = nowSeconds();
    const res = await send(JSON.stringify(entityCreated), { timestamp: ts, signature: sign(body, ts) });
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await send(body, { signature: 'not-a-signature' });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the signature header is missing', async () => {
    const res = await send(body, { signature: null });
    expect(res.status).toBe(401);
  });

  it('returns 401 when the timestamp header is missing', async () => {
    const res = await send(body, { timestamp: null, signature: sign(body, '') });
    expect(res.status).toBe(401);
  });

  it.each([
    ['not JSON', 'not json'],
    ['a JSON array', '[1,2,3]'],
    ['a JSON string', '"hello"'],
    ['JSON null', 'null'],
  ])('acknowledges a signed body that is %s', async (_name, raw) => {
    const res = await send(raw);
    expect(res.status).toBe(200);
  });

  it.each([
    ['SELF_SERVICE_ACTION', actionPayload],
    ['ENTITY_CREATED', entityCreated],
    ['ENTITY_UPDATED', entityUpdated],
    ['ENTITY_DELETED', entityDeleted],
    ['RUN_CREATED', runCreated],
    ['RUN_UPDATED', runUpdated],
    ['custom body', { message: 'hello from Port' }],
  ])('acknowledges %s', async (_name, payload) => {
    const res = await send(JSON.stringify(payload));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.PORT_IO_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.PORT_IO_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await send(body);
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const res = await send(body, { timestamp: String(Math.floor(Date.now() / 1000) - 3600) });
      expect(res.status).toBe(401);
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
