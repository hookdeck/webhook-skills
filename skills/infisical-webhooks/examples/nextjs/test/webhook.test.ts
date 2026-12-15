import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/infisical/route';
import { verifyInfisicalSignature } from '../lib/infisical';

// Synthetic secret key: Infisical uses whatever string you enter as the webhook's secret key
const SECRET = 'test_infisical_secret_key';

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
function sign(body: string | Buffer, { secret = SECRET, timestamp = TIMESTAMP } = {}) {
  return `t=${timestamp};${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

interface Options {
  signature?: string | null;
  contentType?: string;
}

function send(body: string, { signature = sign(body), contentType = 'application/json' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (signature !== null) headers['x-infisical-signature'] = signature;
  return POST(new NextRequest('http://localhost:3000/webhooks/infisical', { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.INFISICAL_WEBHOOK_SECRET = SECRET;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.INFISICAL_WEBHOOK_SECRET = SECRET;
});

describe('Infisical webhook route', () => {
  it('accepts a secrets.modified event with a valid signature', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(JSON.stringify(secretsModified));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith('secrets.modified: prod /backend changed by jane@example.com');
  });

  it('accepts secrets.rotation-failed and test events', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(rotationFailed))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('secrets.rotation-failed: db-password (timeout)');
    expect((await send(JSON.stringify(testEvent))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Infisical test webhook received');
  });

  it('does not sign the timestamp: any t= value verifies', async () => {
    const raw = JSON.stringify(secretsModified);
    expect((await send(raw, { signature: sign(raw, { timestamp: 1 }) })).status).toBe(200);
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    const raw = '{\n  "event": "secrets.modified",  "project": {"environment": "dév ☃"}\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type', async () => {
    expect((await send(JSON.stringify(testEvent), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('logs and accepts events it does not handle', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify({ event: 'something.new' }))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Unhandled Infisical event: something.new');
  });

  it('rejects a missing signature with 401 (a webhook without a secret key sends none)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await send(JSON.stringify(secretsModified), { signature: null })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(secretsModified);
    expect((await send(raw, { signature: sign(raw, { secret: 'another-secret' }) })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(secretsModified);
    expect((await send(raw.replace('/backend', '/frontend'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(secretsModified);
    const hex = crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
    const bad = [
      '',
      hex,
      `t=${TIMESTAMP},${hex}`,
      `t=${TIMESTAMP};${hex.toUpperCase()}`,
      `t=${TIMESTAMP};${hex.slice(0, -1)}`,
      `t=${TIMESTAMP};${hex}0`,
      `t=-1;${hex}`,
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
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const weird = { event: 'secrets.modified', project: { environment: 7, secretPath: ['x'], changedBy: null } };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
    expect((await send(JSON.stringify({ event: 'honey-token.triggered', honeyToken: 'x' }))).status).toBe(200);
  });

  it('returns 500 when the secret is not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.INFISICAL_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(secretsModified))).status).toBe(500);
  });
});

describe('verifyInfisicalSignature', () => {
  it('returns a result object with an error for failures', () => {
    const body = Buffer.from('{"event":"test"}');
    expect(verifyInfisicalSignature(body, sign(body), SECRET)).toEqual({ valid: true });
    expect(verifyInfisicalSignature(body, null, SECRET).valid).toBe(false);
    expect(verifyInfisicalSignature(body, 'garbage', SECRET).error).toBe('Malformed x-infisical-signature header');
  });
});
