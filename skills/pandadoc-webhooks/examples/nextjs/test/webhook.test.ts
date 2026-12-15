import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/pandadoc/route';
import { verifyPandaDocSignature } from '../lib/pandadoc';

// Synthetic shared key
const KEY = 'test_pandadoc_shared_key';

// Known answer computed with PandaDoc's documented algorithm (hex HMAC-SHA256 of the raw body)
// for the document_creation_failed payload from PandaDoc's webhook reference
const KNOWN_BODY =
  '[{"event":"document_creation_failed","data":{"id":"ptSNky6J4Q8yDh3QKwa7fZ","error":{"type":"validation_error","detail":"Role for form field with name=\'userName\' is not provided in payload"}}}]';
const KNOWN_SIGNATURE = '5272a4de8d56277db55f423f9dfe123aedfaa510e524f72e5bdb0a9f8672fd8b';

const stateChanged = [
  { event: 'document_state_changed', data: { id: 'eHCjisfzWydzJnbqnBbvAj', status: 'document.completed' } },
];
const twoEvents = [
  { event: 'recipient_completed', data: { id: 'doc_1', action_by: { email: 'john.doe@example.com' } } },
  { event: 'document_completed_pdf_ready', data: { id: 'doc_1' } },
];

function sign(body: string, key = KEY) {
  return crypto.createHmac('sha256', key).update(body).digest('hex');
}

interface Options {
  query?: string;
  contentType?: string;
  headers?: Record<string, string>;
}

function send(body: string, { query, contentType = 'application/json', headers = {} }: Options = {}) {
  const qs = query === undefined ? `?signature=${sign(body)}` : query;
  const allHeaders: Record<string, string> = { 'content-type': contentType, ...headers };
  return POST(new NextRequest(`http://localhost:3000/webhooks/pandadoc${qs}`, { method: 'POST', headers: allHeaders, body }));
}

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  process.env.PANDADOC_WEBHOOK_KEY = KEY;
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('PandaDoc webhook route', () => {
  it('matches the known answer', async () => {
    expect(sign(KNOWN_BODY)).toBe(KNOWN_SIGNATURE);
    expect(verifyPandaDocSignature(Buffer.from(KNOWN_BODY), [KNOWN_SIGNATURE], KEY)).toBe(true);
    const res = await send(KNOWN_BODY, { query: `?signature=${KNOWN_SIGNATURE}` });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('handles every event in the array and logs the delivery id', async () => {
    const res = await send(JSON.stringify(twoEvents), { headers: { 'X-PandaDoc-Webhook-Event-Id': 'evt-uuid-1' } });
    expect(res.status).toBe(200);
    expect(log).toHaveBeenCalledWith('PandaDoc delivery evt-uuid-1: 2 event(s)');
    expect(log).toHaveBeenCalledWith('recipient_completed: john.doe@example.com completed document doc_1');
    expect(log).toHaveBeenCalledWith('document_completed_pdf_ready: PDF ready for document doc_1');
  });

  it('accepts document_state_changed, other query parameters and uppercase hex', async () => {
    const raw = JSON.stringify(stateChanged);
    expect((await send(raw)).status).toBe(200);
    expect((await send(raw, { query: `?workspace_id=abc&signature=${sign(raw)}` })).status).toBe(200);
    expect((await send(raw, { query: `?signature=${sign(raw).toUpperCase()}` })).status).toBe(200);
    expect(log).toHaveBeenCalledWith('document_state_changed: document eHCjisfzWydzJnbqnBbvAj is now document.completed');
  });

  it('verifies the exact bytes received, for any content type', async () => {
    const raw = '[\n  {"event": "document_updated",   "data": {"id": "d1", "name": "café ☃"}}\n]';
    expect((await send(raw)).status).toBe(200);
    expect((await send(raw, { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects a missing, empty, valueless or repeated signature parameter', async () => {
    const raw = JSON.stringify(stateChanged);
    const good = sign(raw);
    for (const query of ['', '?signature=', '?signature', '?workspace_id=abc', `?signature=${good}&signature=${good}`, `?Signature=${good}`]) {
      expect((await send(raw, { query })).status).toBe(401);
    }
    expect((await send(raw, { query: '', headers: { signature: good } })).status).toBe(401);
  });

  it('rejects a wrong key, a tampered body and malformed values', async () => {
    const raw = JSON.stringify(stateChanged);
    const good = sign(raw);
    expect((await send(raw, { query: `?signature=${sign(raw, 'another-key')}` })).status).toBe(401);
    expect((await send(raw.replace('completed', 'declined'), { query: `?signature=${good}` })).status).toBe(401);
    for (const value of [good.slice(0, -1), `${good}0`, `sha256=${good}`, `${good.slice(0, -1)}g`, `${good}%20`]) {
      expect((await send(raw, { query: `?signature=${value}` })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON or a non-array body after a valid signature', async () => {
    for (const raw of ['not json', 'null', '{"event":"document_updated"}', '42', '"text"']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('skips wrong-typed items and accepts an empty array', async () => {
    expect((await send(JSON.stringify([null, 5, 'x', [], { event: 7, data: 'y' }]))).status).toBe(200);
    expect((await send('[]')).status).toBe(200);
  });

  it('logs and accepts events it does not handle', async () => {
    expect((await send(JSON.stringify([{ event: 'template_created', data: { id: 't1' } }]))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Unhandled PandaDoc event: template_created');
  });

  it('returns 500 when the shared key is not configured', async () => {
    delete process.env.PANDADOC_WEBHOOK_KEY;
    expect((await send(JSON.stringify(stateChanged))).status).toBe(500);
  });
});
