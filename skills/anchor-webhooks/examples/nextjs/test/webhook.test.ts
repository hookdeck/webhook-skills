import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/anchor/route';
import { verifyAnchorSignature } from '../lib/anchor';

// Synthetic token (Anchor lets you choose it when creating the webhook)
const TOKEN = 'test_anchor_token_5f2c9e';

// Known answer from the JavaScript sample in Anchor's "Securing your Webhooks" docs
const DOCS_TOKEN = '1234';
const DOCS_BODY = '{"hello": "world"}';
const DOCS_SIGNATURE = 'NDlhNDE3NGQ1ODI2ZTUzNWU2NDg1NDVhNWJiNTU3NDU4OGJhZWVjZA==';

// Event shape from Anchor's Webhooks overview
const payinReceived = {
  data: {
    id: '17314910010651037850-anc_py_et',
    type: 'payin.received',
    attributes: { createdAt: '2024-11-13T09:43:21.065172119' },
    relationships: { payIn: { data: { id: '17314909327443804742-anc_py', type: 'PayIn' } } },
  },
};

// Anchor's scheme: base64 of the lowercase hex HMAC-SHA1 digest text
function sign(body: string, token = TOKEN) {
  return Buffer.from(crypto.createHmac('sha1', token).update(body).digest('hex')).toString('base64');
}

interface Options {
  signature?: string | null;
  contentType?: string;
}

function send(body: string, { signature = sign(body), contentType = 'application/json' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (signature !== null) headers['x-anchor-signature'] = signature;
  return POST(new NextRequest('http://localhost:3000/webhooks/anchor', { method: 'POST', headers, body }));
}

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  process.env.ANCHOR_WEBHOOK_SECRET = TOKEN;
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  process.env.ANCHOR_WEBHOOK_SECRET = TOKEN;
});

describe('Anchor webhook route', () => {
  it("matches the known answer from Anchor's docs", async () => {
    expect(sign(DOCS_BODY, DOCS_TOKEN)).toBe(DOCS_SIGNATURE);
    expect(verifyAnchorSignature(Buffer.from(DOCS_BODY), DOCS_SIGNATURE, DOCS_TOKEN)).toBe(true);
    process.env.ANCHOR_WEBHOOK_SECRET = DOCS_TOKEN;
    const res = await send(DOCS_BODY, { signature: DOCS_SIGNATURE });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('rejects the docs example when the body loses its space', async () => {
    process.env.ANCHOR_WEBHOOK_SECRET = DOCS_TOKEN;
    expect((await send('{"hello":"world"}', { signature: DOCS_SIGNATURE })).status).toBe(401);
  });

  it('accepts a payin.received event and dispatches on data.type', async () => {
    expect((await send(JSON.stringify(payinReceived))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('payin.received: incoming money (payIn=PayIn:17314909327443804742-anc_py)');
  });

  it('logs and accepts events it does not handle', async () => {
    expect((await send(JSON.stringify({ data: { id: 'evt_1', type: 'statement.completed' } }))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Unhandled Anchor event: statement.completed');
  });

  it('verifies the exact bytes received, for any content type', async () => {
    const raw = '{\n  "data": {"id": "evt_1",  "type": "customer.created", "note": "café ☃"}\n}';
    expect((await send(raw)).status).toBe(200);
    expect((await send(raw, { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects a missing or empty signature with 401', async () => {
    const raw = JSON.stringify(payinReceived);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { signature: '' })).status).toBe(401);
  });

  it('rejects a wrong token and a tampered body', async () => {
    const raw = JSON.stringify(payinReceived);
    expect((await send(raw, { signature: sign(raw, 'another-token') })).status).toBe(401);
    expect((await send(raw.replace('payin.received', 'payment.settled'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects other encodings of the digest', async () => {
    const raw = JSON.stringify(payinReceived);
    const hex = crypto.createHmac('sha1', TOKEN).update(raw).digest('hex');
    const malformed = [
      crypto.createHmac('sha1', TOKEN).update(raw).digest('base64'),
      hex,
      Buffer.from(hex.toUpperCase()).toString('base64'),
      Buffer.from(crypto.createHmac('sha256', TOKEN).update(raw).digest('hex')).toString('base64'),
      sign(raw).slice(0, -2),
      `${sign(raw)}x`,
      `sha1=${sign(raw)}`,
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
    const weird = { data: { id: 7, type: ['x'], relationships: { a: 'b', c: { data: 'd' } } } };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
  });

  it('returns 500 when the token is not configured', async () => {
    delete process.env.ANCHOR_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(payinReceived))).status).toBe(500);
  });
});

describe('verifyAnchorSignature', () => {
  it('rejects missing headers and surrounding whitespace', () => {
    const body = Buffer.from(DOCS_BODY);
    expect(verifyAnchorSignature(body, null, DOCS_TOKEN)).toBe(false);
    expect(verifyAnchorSignature(body, undefined, DOCS_TOKEN)).toBe(false);
    expect(verifyAnchorSignature(body, `${DOCS_SIGNATURE}\n`, DOCS_TOKEN)).toBe(false);
  });
});
