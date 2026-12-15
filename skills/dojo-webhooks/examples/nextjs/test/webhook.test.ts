import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/dojo/route';
import { verifyDojoSignature } from '../lib/dojo';

// Synthetic secret for most tests; Dojo's worked example uses its own published secret below
const SECRET = 'test_dojo_secret_value_123';

// Dojo's published worked example (docs.dojo.tech/development-resources/webhooks)
const VECTOR_SECRET = 'PDYkJQq6sESYHp_zJuTTBQ';
const VECTOR_BODY =
  '{"id":"evt_hnnHxIKR_Uy6bhZCusCltw","event":"payment_intent.created","accountId":"acc_test","createdAt":"2022-02-01T13:07:41.8667859Z","data":{"paymentIntentId":"pi_vpwd4ooAPEqyNAQe4z89WQ","paymentStatus":"Created","captureMode":"Auto"}}';
const VECTOR_SIGNATURE =
  'sha256=4B-49-F8-FE-25-A7-E6-7D-00-4F-A7-9C-F8-0B-63-00-C7-77-B4-F2-2D-E5-E1-22-84-FA-04-18-50-A1-76-FD';

const statusUpdated = {
  id: 'evt_status_1',
  event: 'payment_intent.status_updated',
  accountId: 'acc_test',
  createdAt: '2026-06-08T13:07:41.8667859Z',
  data: { paymentIntentId: 'pi_123', paymentStatus: 'Captured', captureMode: 'Auto' },
};
const terminalStatus = {
  id: 'evt_terminal_1',
  event: 'terminal_session.status_updated',
  data: { terminalSessionId: 'ts_456', state: 'Authorized', terminalId: 'tm_1' },
};

// Dojo's format: "sha256=" + uppercase hex byte pairs joined by "-"
function sign(body: string, secret = SECRET) {
  const hex = crypto.createHmac('sha256', secret).update(body).digest('hex').toUpperCase();
  return `sha256=${(hex.match(/../g) || []).join('-')}`;
}

interface Options {
  signature?: string | null;
  contentType?: string;
}

function send(body: string, { signature = sign(body), contentType = 'application/json' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (signature !== null) headers['Dojo-Signature'] = signature;
  return POST(new NextRequest('http://localhost:3000/webhooks/dojo', { method: 'POST', headers, body }));
}

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  process.env.DOJO_WEBHOOK_SECRET = SECRET;
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  process.env.DOJO_WEBHOOK_SECRET = SECRET;
});

describe('Dojo webhook route', () => {
  it("matches Dojo's published worked example", async () => {
    expect(sign(VECTOR_BODY, VECTOR_SECRET)).toBe(VECTOR_SIGNATURE);
    expect(verifyDojoSignature(Buffer.from(VECTOR_BODY), VECTOR_SIGNATURE, VECTOR_SECRET)).toBe(true);
    process.env.DOJO_WEBHOOK_SECRET = VECTOR_SECRET;
    const res = await send(VECTOR_BODY, { signature: VECTOR_SIGNATURE });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith('payment_intent.created: payment intent pi_vpwd4ooAPEqyNAQe4z89WQ is Created');
  });

  it('rejects the worked example when the body is pretty-printed', async () => {
    process.env.DOJO_WEBHOOK_SECRET = VECTOR_SECRET;
    const pretty = JSON.stringify(JSON.parse(VECTOR_BODY), null, 2);
    expect((await send(pretty, { signature: VECTOR_SIGNATURE })).status).toBe(401);
  });

  it('accepts payment intent and terminal session events', async () => {
    expect((await send(JSON.stringify(statusUpdated))).status).toBe(200);
    expect((await send(JSON.stringify(terminalStatus))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('payment_intent.status_updated: payment intent pi_123 is Captured');
    expect(log).toHaveBeenCalledWith('terminal_session.status_updated: terminal session ts_456 state Authorized');
  });

  it('handles payment_intent.send-receipt (hyphenated name)', async () => {
    const body = { ...statusUpdated, event: 'payment_intent.send-receipt' };
    expect((await send(JSON.stringify(body))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('payment_intent.send-receipt: send a receipt for pi_123');
  });

  it('logs and accepts events it does not handle', async () => {
    expect((await send(JSON.stringify({ id: 'evt_x', event: 'something.new' }))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Unhandled Dojo event: something.new');
  });

  it('verifies the exact bytes received, for any content type', async () => {
    const raw = '{\n  "id": "evt_1",  "event": "payment_intent.created", "note": "café ☃"\n}';
    expect((await send(raw)).status).toBe(200);
    expect((await send(raw, { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects a missing or empty signature with 401', async () => {
    const raw = JSON.stringify(statusUpdated);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { signature: '' })).status).toBe(401);
  });

  it('rejects a wrong secret and a tampered body', async () => {
    const raw = JSON.stringify(statusUpdated);
    expect((await send(raw, { signature: sign(raw, 'another-secret') })).status).toBe(401);
    expect((await send(raw.replace('Captured', 'Refunded'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects malformed signature values', async () => {
    const raw = JSON.stringify(statusUpdated);
    const good = sign(raw);
    const hex = crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
    const malformed = [
      good.slice('sha256='.length),
      good.toLowerCase(),
      `sha256=${hex.toUpperCase()}`,
      `sha256=${hex}`,
      `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('base64')}`,
      `${good}-00`,
      good.slice(0, -3),
      `sha1=${good.slice(7)}`,
    ];
    for (const signature of malformed) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON or a non-object body after a valid signature', async () => {
    for (const raw of ['not json', 'null', '[1,2]', '42', '"text"']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    expect((await send(JSON.stringify({ id: 5, event: 'payment_intent.created', data: ['x'] }))).status).toBe(200);
  });

  it('returns 500 when the secret is not configured', async () => {
    delete process.env.DOJO_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(statusUpdated))).status).toBe(500);
  });
});

describe('verifyDojoSignature', () => {
  it('rejects missing headers and surrounding whitespace', () => {
    const body = Buffer.from(VECTOR_BODY);
    expect(verifyDojoSignature(body, null, VECTOR_SECRET)).toBe(false);
    expect(verifyDojoSignature(body, undefined, VECTOR_SECRET)).toBe(false);
    expect(verifyDojoSignature(body, `${VECTOR_SIGNATURE}\n`, VECTOR_SECRET)).toBe(false);
  });
});
