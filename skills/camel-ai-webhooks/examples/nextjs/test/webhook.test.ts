import crypto from 'crypto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { POST, verifyCamelRunWebhook } from '../app/webhooks/camel-ai/route';

// camelRun v2 secrets are used verbatim: no `whsec_` prefix, no base64 decode.
const SECRET = 'camelrun_test_secret';

const EVENT_TYPES = [
  'run.completed',
  'run.failed',
  'run.cancelled',
  'run.input_required',
  'agent.dream_completed',
  'voice.session.started',
  'voice.utterance',
  'voice.agent.replied',
  'voice.session.ended',
  'usage.recorded',
];

function sign(timestamp: string, body: string, secret = SECRET): string {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

function makeEvent(type = 'run.completed', id = 'evt_test_123'): string {
  return JSON.stringify({
    id,
    type,
    tenantId: 'tnt_test',
    createdAt: Date.now(),
    data: { agentId: 'agt_test', runId: 'run_test' },
  });
}

function signedHeaders(
  body: string,
  opts: { id?: string; type?: string; timestamp?: number; secret?: string } = {}
): Record<string, string> {
  const { id = 'evt_test_123', type = 'run.completed', timestamp, secret } = opts;
  const ts = String(timestamp ?? Math.floor(Date.now() / 1000));
  return {
    'x-camelrun-signature': `t=${ts},v1=${sign(ts, body, secret)}`,
    'x-camelrun-event': type,
    'x-camelrun-delivery': id,
    'x-camelrun-timestamp': ts,
  };
}

function post(body: string, headers: Record<string, string>, contentType = 'application/json') {
  return POST(
    new Request('http://localhost:3000/webhooks/camel-ai', {
      method: 'POST',
      headers: { 'content-type': contentType, ...headers },
      body,
    })
  );
}

describe('camelRun v2 signature construction', () => {
  // Known-answer test: pins the exact signed string `${t}.${rawBody}`, the
  // HMAC-SHA256 primitive and the hex encoding against a fixed vector. If any
  // of those three change, this fails even though every status-code test
  // below would still pass.
  it('matches a fixed HMAC-SHA256 hex vector over `${t}.${rawBody}`', () => {
    const body =
      '{"id":"evt_kat","type":"run.completed","tenantId":"tnt_kat","createdAt":1763760000000,"data":{}}';
    const expected = 'ba59f5f856f2e608e0d8fbf4f3432c369a686e35257bf1a12c885af87371bbfa';

    expect(sign('1763760000', body)).toBe(expected);

    // Window disabled so the fixed 2025 timestamp stays verifiable.
    expect(
      verifyCamelRunWebhook(body, `t=1763760000,v1=${expected}`, SECRET, { maxAgeSeconds: null })
    ).toBe(true);
  });

  it('uses the secret verbatim, not base64-decoded as v1 did', () => {
    const body = makeEvent();
    const ts = String(Math.floor(Date.now() / 1000));
    const decodedKey = Buffer.from(SECRET, 'base64'); // the v1 key derivation
    const wrong = crypto.createHmac('sha256', decodedKey).update(`${ts}.${body}`).digest('hex');

    expect(verifyCamelRunWebhook(body, `t=${ts},v1=${wrong}`, SECRET)).toBe(false);
  });

  it('rejects a base64 digest, which is the v1 encoding', () => {
    const body = makeEvent();
    const ts = String(Math.floor(Date.now() / 1000));
    const b64 = crypto.createHmac('sha256', SECRET).update(`${ts}.${body}`).digest('base64');

    expect(verifyCamelRunWebhook(body, `t=${ts},v1=${b64}`, SECRET)).toBe(false);
  });

  it('does not sign the event id, unlike the v1 three-part string', () => {
    const body = makeEvent('run.completed', 'evt_threepart');
    const ts = String(Math.floor(Date.now() / 1000));
    const threePart = crypto
      .createHmac('sha256', SECRET)
      .update(`evt_threepart.${ts}.${body}`)
      .digest('hex');

    expect(verifyCamelRunWebhook(body, `t=${ts},v1=${threePart}`, SECRET)).toBe(false);
  });
});

describe('camelRun webhook handler', () => {
  beforeEach(() => {
    process.env.CAMEL_AI_WEBHOOK_SECRET = SECRET;
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('accepts a valid signed delivery', async () => {
    const body = makeEvent();
    const res = await post(body, signedHeaders(body, { id: 'evt_valid_1' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it.each(EVENT_TYPES)('handles %s', async (type) => {
    const id = `evt_${type}`;
    const body = makeEvent(type, id);
    const res = await post(body, signedHeaders(body, { id, type }));
    expect(res.status).toBe(200);
  });

  it('accepts any content type because the raw bytes are verified', async () => {
    const body = makeEvent('run.failed', 'evt_ct_1');
    const res = await post(body, signedHeaders(body, { id: 'evt_ct_1' }), 'text/plain');
    expect(res.status).toBe(200);
  });

  it('tolerates spaces around the signature parts', async () => {
    const body = makeEvent('run.cancelled', 'evt_spaces_1');
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await post(body, {
      'x-camelrun-signature': `t = ${ts} , v1 = ${sign(ts, body)}`,
      'x-camelrun-delivery': 'evt_spaces_1',
    });
    expect(res.status).toBe(200);
  });

  it('rejects a tampered body', async () => {
    const body = makeEvent();
    const headers = signedHeaders(body, { id: 'evt_tamper_1' });
    const res = await post(body.replace('run.completed', 'run.failed'), headers);
    expect(res.status).toBe(400);
  });

  it('rejects a signature made with another endpoint secret', async () => {
    const body = makeEvent();
    const res = await post(
      body,
      signedHeaders(body, { id: 'evt_other_1', secret: 'some_other_endpoint_secret' })
    );
    expect(res.status).toBe(400);
  });

  it('rejects a timestamp outside the default 5-minute window', async () => {
    const body = makeEvent();
    const old = Math.floor(Date.now() / 1000) - 600;
    const res = await post(body, signedHeaders(body, { id: 'evt_old_1', timestamp: old }));
    expect(res.status).toBe(400);
  });

  it('rejects a replayed timestamp signed for a different time', async () => {
    const body = makeEvent();
    const ts = Math.floor(Date.now() / 1000);
    const res = await post(body, {
      'x-camelrun-signature': `t=${ts},v1=${sign(String(ts - 600), body)}`,
      'x-camelrun-delivery': 'evt_moved_1',
    });
    expect(res.status).toBe(400);
  });

  it('rejects a missing signature header', async () => {
    const res = await post(makeEvent(), {});
    expect(res.status).toBe(400);
  });

  it('rejects a signature header with no v1 part', async () => {
    const body = makeEvent();
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await post(body, { 'x-camelrun-signature': `t=${ts}` });
    expect(res.status).toBe(400);
  });

  it('rejects a non-numeric timestamp', async () => {
    const body = makeEvent();
    const res = await post(body, {
      'x-camelrun-signature': `t=not-a-number,v1=${sign('0', body)}`,
    });
    expect(res.status).toBe(400);
  });

  it('rejects a non-hex signature', async () => {
    const body = makeEvent();
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await post(body, { 'x-camelrun-signature': `t=${ts},v1=zzzz` });
    expect(res.status).toBe(400);
  });

  it('rejects v1 Standard Webhooks headers, which v2 no longer sends', async () => {
    const body = makeEvent();
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await post(body, {
      'webhook-id': 'evt_v1',
      'webhook-timestamp': ts,
      'webhook-signature': `v1,${crypto
        .createHmac('sha256', SECRET)
        .update(`evt_v1.${ts}.${body}`)
        .digest('base64')}`,
    });
    expect(res.status).toBe(400);
  });

  it('rejects a correctly signed body that is not JSON', async () => {
    const body = 'not json at all';
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await post(body, {
      'x-camelrun-signature': `t=${ts},v1=${sign(ts, body)}`,
      'x-camelrun-delivery': 'evt_notjson',
    });
    expect(res.status).toBe(400);
  });

  it('rejects a correctly signed JSON array, which is not an envelope', async () => {
    const body = '[]';
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await post(body, {
      'x-camelrun-signature': `t=${ts},v1=${sign(ts, body)}`,
      'x-camelrun-delivery': 'evt_array',
    });
    expect(res.status).toBe(400);
  });

  it('acknowledges a retried delivery without reprocessing it', async () => {
    const body = makeEvent('run.completed', 'evt_dup_1');
    const headers = signedHeaders(body, { id: 'evt_dup_1' });
    const first = await post(body, headers);
    const second = await post(body, headers);
    expect(first.status).toBe(200);
    expect(await second.json()).toEqual({ received: true, duplicate: true });
  });

  it('fails closed when no secret is configured', async () => {
    const body = makeEvent();
    const headers = signedHeaders(body, { id: 'evt_nosecret' });
    delete process.env.CAMEL_AI_WEBHOOK_SECRET;
    const res = await post(body, headers);
    expect(res.status).toBe(500);
  });
});
