const crypto = require('crypto');
const request = require('supertest');

// Synthetic secret key: Infisical uses whatever string you enter as the webhook's secret key
const SECRET = 'test_infisical_secret_key';
process.env.INFISICAL_WEBHOOK_SECRET = SECRET;

const { app, verifyInfisicalSignature } = require('../src/index');

// Payloads based on the examples in Infisical's webhook docs
const TIMESTAMP = 1787222520000;
const secretsModified = {
  event: 'secrets.modified',
  project: {
    workspaceId: 'proj_123',
    projectId: 'proj_123',
    projectName: 'payments',
    environment: 'prod',
    environmentName: 'Production',
    secretPath: '/backend',
    changedBy: 'jane@example.com',
    changedByActorType: 'user',
  },
  timestamp: TIMESTAMP,
};
const rotationFailed = {
  event: 'secrets.rotation-failed',
  project: { projectId: 'proj_123', environment: 'prod', rotationName: 'db-password', errorMessage: 'timeout' },
  timestamp: TIMESTAMP,
};
const testEvent = {
  event: 'test',
  project: { workspaceId: 'proj_123', projectId: 'proj_123', environment: 'dev', environmentName: 'Development', secretPath: '/' },
  timestamp: TIMESTAMP,
};

// Infisical signs only the raw body: "t=<ms>;" + hex(HMAC-SHA256(secret key, body))
function sign(body, { secret = SECRET, timestamp = TIMESTAMP } = {}) {
  return `t=${timestamp};${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

function send(rawBody, { signature = sign(rawBody), contentType = 'application/json' } = {}) {
  let req = request(app).post('/webhooks/infisical').set('Content-Type', contentType);
  if (signature !== null) req = req.set('x-infisical-signature', signature);
  return req.send(rawBody);
}

describe('Infisical webhook verification', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('accepts a secrets.modified event with a valid signature', async () => {
    const res = await send(JSON.stringify(secretsModified));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith('secrets.modified: prod /backend changed by jane@example.com');
  });

  it('accepts secrets.rotation-failed and test events', async () => {
    expect((await send(JSON.stringify(rotationFailed))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('secrets.rotation-failed: db-password (timeout)');
    expect((await send(JSON.stringify(testEvent))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Infisical test webhook received');
  });

  it('does not sign the timestamp: any t= value verifies', async () => {
    const raw = JSON.stringify(secretsModified);
    const res = await send(raw, { signature: sign(raw, { timestamp: 1 }) });
    expect(res.status).toBe(200);
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    const raw = '{\n  "event": "secrets.modified",  "project": {"environment": "dév ☃"}\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type', async () => {
    expect((await send(JSON.stringify(testEvent), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('logs and accepts events it does not handle', async () => {
    const res = await send(JSON.stringify({ event: 'something.new' }));
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled Infisical event: something.new');
  });

  it('rejects a missing signature with 401 (a webhook without a secret key sends none)', async () => {
    expect((await send(JSON.stringify(secretsModified), { signature: null })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    const raw = JSON.stringify(secretsModified);
    expect((await send(raw, { signature: sign(raw, { secret: 'another-secret' }) })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const raw = JSON.stringify(secretsModified);
    expect((await send(raw.replace('/backend', '/frontend'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    const raw = JSON.stringify(secretsModified);
    const hex = crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
    const bad = [
      '',
      hex, // no t= part
      `t=${TIMESTAMP},${hex}`, // wrong separator
      `t=${TIMESTAMP};${hex.toUpperCase()}`, // Infisical sends lowercase hex
      `t=${TIMESTAMP};${hex.slice(0, -1)}`, // too short
      `t=${TIMESTAMP};${hex}0`, // too long
      `t=-1;${hex}`, // timestamp must be digits only
      `t=12a;${hex}`,
      `t=;${hex}`,
      `t=${TIMESTAMP};sha256=${hex}`,
      `t=${TIMESTAMP};${crypto.createHmac('sha256', SECRET).update(raw).digest('base64')}`,
    ];
    for (const signature of bad) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
  });

  it('returns 400 when the body is not a JSON object', async () => {
    for (const raw of ['null', '[1,2]', '42', '"text"']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    const weird = { event: 'secrets.modified', project: { environment: 7, secretPath: ['x'], changedBy: null } };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
    expect((await send(JSON.stringify({ event: 'honey-token.triggered', honeyToken: 'x' }))).status).toBe(200);
  });

  it('returns 500 when the secret is not configured', async () => {
    delete process.env.INFISICAL_WEBHOOK_SECRET;
    try {
      expect((await send(JSON.stringify(secretsModified))).status).toBe(500);
    } finally {
      process.env.INFISICAL_WEBHOOK_SECRET = SECRET;
    }
  });
});

describe('verifyInfisicalSignature', () => {
  it('handles non-string headers', () => {
    const body = Buffer.from('{"event":"test"}');
    expect(verifyInfisicalSignature(body, sign(body), SECRET)).toBe(true);
    expect(verifyInfisicalSignature(body, undefined, SECRET)).toBe(false);
    expect(verifyInfisicalSignature(body, ['a', 'b'], SECRET)).toBe(false);
  });
});
