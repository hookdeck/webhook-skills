const crypto = require('crypto');
const request = require('supertest');

// Synthetic shared key
const KEY = 'test_pandadoc_shared_key';
process.env.PANDADOC_WEBHOOK_KEY = KEY;

const { app, verifyPandaDocSignature, signatureParams } = require('../src/index');

// Known answer computed with PandaDoc's documented algorithm (hex HMAC-SHA256 of the raw body)
// for the document_creation_failed payload from PandaDoc's webhook reference
const KNOWN_BODY =
  '[{"event":"document_creation_failed","data":{"id":"ptSNky6J4Q8yDh3QKwa7fZ","error":{"type":"validation_error","detail":"Role for form field with name=\'userName\' is not provided in payload"}}}]';
const KNOWN_SIGNATURE = '5272a4de8d56277db55f423f9dfe123aedfaa510e524f72e5bdb0a9f8672fd8b';

const stateChanged = [
  {
    event: 'document_state_changed',
    data: { id: 'eHCjisfzWydzJnbqnBbvAj', name: 'My document', status: 'document.completed', recipients: [] },
  },
];
const twoEvents = [
  { event: 'recipient_completed', data: { id: 'doc_1', action_by: { email: 'john.doe@example.com' } } },
  { event: 'document_completed_pdf_ready', data: { id: 'doc_1' } },
];

function sign(body, key = KEY) {
  return crypto.createHmac('sha256', key).update(body).digest('hex');
}

// query: the raw query string to append, or undefined to build "?signature=<valid>"
function send(rawBody, { query, contentType = 'application/json', eventId = 'f3a6c0de-0000-4000-8000-000000000001' } = {}) {
  const qs = query === undefined ? `?signature=${sign(rawBody)}` : query;
  let req = request(app).post(`/webhooks/pandadoc${qs}`).set('Content-Type', contentType);
  if (eventId) req = req.set('X-PandaDoc-Webhook-Event-Id', eventId);
  return req.send(rawBody);
}

describe('PandaDoc webhook verification', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env.PANDADOC_WEBHOOK_KEY = KEY;
  });

  it('matches the known answer', async () => {
    expect(sign(KNOWN_BODY)).toBe(KNOWN_SIGNATURE);
    expect(verifyPandaDocSignature(Buffer.from(KNOWN_BODY), [KNOWN_SIGNATURE], KEY)).toBe(true);
    const res = await send(KNOWN_BODY, { query: `?signature=${KNOWN_SIGNATURE}` });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith(
      "document_creation_failed: document ptSNky6J4Q8yDh3QKwa7fZ failed: Role for form field with name='userName' is not provided in payload"
    );
  });

  it('accepts a document_state_changed event', async () => {
    expect((await send(JSON.stringify(stateChanged))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('document_state_changed: document eHCjisfzWydzJnbqnBbvAj is now document.completed');
  });

  it('handles every event in the array', async () => {
    expect((await send(JSON.stringify(twoEvents))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('PandaDoc delivery f3a6c0de-0000-4000-8000-000000000001: 2 event(s)');
    expect(logSpy).toHaveBeenCalledWith('recipient_completed: john.doe@example.com completed document doc_1');
    expect(logSpy).toHaveBeenCalledWith('document_completed_pdf_ready: PDF ready for document doc_1');
  });

  it('accepts other query parameters next to the signature', async () => {
    const raw = JSON.stringify(stateChanged);
    expect((await send(raw, { query: `?workspace_id=abc&signature=${sign(raw)}` })).status).toBe(200);
    expect((await send(raw, { query: `?signature=${sign(raw)}&workspace_id=abc` })).status).toBe(200);
  });

  it('accepts an uppercase hex signature', async () => {
    const raw = JSON.stringify(stateChanged);
    expect((await send(raw, { query: `?signature=${sign(raw).toUpperCase()}` })).status).toBe(200);
  });

  it('logs and accepts events it does not handle, and an empty array', async () => {
    expect((await send(JSON.stringify([{ event: 'template_created', data: { id: 't1' } }]))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled PandaDoc event: template_created');
    expect((await send('[]')).status).toBe(200);
  });

  it('verifies the exact bytes received, for any content type', async () => {
    const raw = '[\n  {"event": "document_updated",   "data": {"id": "d1", "name": "café ☃"}}\n]';
    expect((await send(raw)).status).toBe(200);
    expect((await send(raw, { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects a missing, empty or valueless signature parameter', async () => {
    const raw = JSON.stringify(stateChanged);
    for (const query of ['', '?', '?signature=', '?signature', '?workspace_id=abc']) {
      expect((await send(raw, { query })).status).toBe(401);
    }
  });

  it('rejects a repeated signature parameter, even if one value is valid', async () => {
    const raw = JSON.stringify(stateChanged);
    const good = sign(raw);
    expect((await send(raw, { query: `?signature=${good}&signature=${good}` })).status).toBe(401);
    expect((await send(raw, { query: `?signature=${good}&signature=${'0'.repeat(64)}` })).status).toBe(401);
  });

  it('does not read the signature from other names or from a header', async () => {
    const raw = JSON.stringify(stateChanged);
    expect((await send(raw, { query: `?Signature=${sign(raw)}` })).status).toBe(401);
    const res = await request(app)
      .post('/webhooks/pandadoc')
      .set('Content-Type', 'application/json')
      .set('signature', sign(raw))
      .send(raw);
    expect(res.status).toBe(401);
  });

  it('rejects a wrong key and a tampered body', async () => {
    const raw = JSON.stringify(stateChanged);
    expect((await send(raw, { query: `?signature=${sign(raw, 'another-key')}` })).status).toBe(401);
    expect((await send(raw.replace('completed', 'declined'), { query: `?signature=${sign(raw)}` })).status).toBe(401);
  });

  it('rejects malformed signature values', async () => {
    const raw = JSON.stringify(stateChanged);
    const good = sign(raw);
    const base64 = encodeURIComponent(crypto.createHmac('sha256', KEY).update(raw).digest('base64'));
    for (const value of [good.slice(0, -1), `${good}0`, `sha256=${good}`, base64, `${good.slice(0, -1)}g`, `${good}%20`]) {
      expect((await send(raw, { query: `?signature=${value}` })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON or a non-array body after a valid signature', async () => {
    for (const raw of ['not json', 'null', '{"event":"document_updated"}', '42', '"text"']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('skips wrong-typed items instead of failing', async () => {
    const weird = JSON.stringify([null, 5, 'x', [], { event: 7, data: 'y' }, { event: 'recipient_completed', data: { action_by: 'z' } }]);
    expect((await send(weird)).status).toBe(200);
  });

  it('returns 500 when the shared key is not configured', async () => {
    delete process.env.PANDADOC_WEBHOOK_KEY;
    expect((await send(JSON.stringify(stateChanged))).status).toBe(500);
  });
});

describe('helpers', () => {
  it('signatureParams returns every value', () => {
    expect(signatureParams('/webhooks/pandadoc?a=1&signature=x&signature=y')).toEqual(['x', 'y']);
    expect(signatureParams('/webhooks/pandadoc')).toEqual([]);
  });

  it('verifyPandaDocSignature rejects anything but one well-formed value', () => {
    const body = Buffer.from(KNOWN_BODY);
    expect(verifyPandaDocSignature(body, [], KEY)).toBe(false);
    expect(verifyPandaDocSignature(body, undefined, KEY)).toBe(false);
    expect(verifyPandaDocSignature(body, [`${KNOWN_SIGNATURE}\n`], KEY)).toBe(false);
    expect(verifyPandaDocSignature(body, [KNOWN_SIGNATURE, KNOWN_SIGNATURE], KEY)).toBe(false);
  });
});
