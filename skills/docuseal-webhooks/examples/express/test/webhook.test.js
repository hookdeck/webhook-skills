const crypto = require('crypto');
const request = require('supertest');

// DocuSeal secrets are 'whsec_' + base64 of 24 random bytes, used WHOLE as the HMAC key.
// This synthetic one is 'whsec_' + base64('docuseal-test-secret-key').
const SECRET = 'whsec_ZG9jdXNlYWwtdGVzdC1zZWNyZXQta2V5';
process.env.DOCUSEAL_WEBHOOK_SECRET = SECRET;

const { app, verifyDocusealSignature } = require('../src/index');

// Payloads trimmed from the examples in DocuSeal's webhook API reference
const formCompleted = {
  event_type: 'form.completed',
  timestamp: '2023-09-24T13:48:36Z',
  data: {
    id: 1,
    submission_id: 12,
    email: 'john.doe@example.com',
    status: 'completed',
    role: 'First Party',
    documents: [{ name: 'sample-document', url: 'https://docuseal.com/file/eyJfcmFpbHMiOnsib/sample-document.pdf' }],
  },
};
const submissionCompleted = {
  event_type: 'submission.completed',
  timestamp: '2024-05-26T17:40:01.518Z',
  data: { id: 1, name: 'Sample Submission', status: 'completed', submitters: [] },
};
const templateCreated = {
  event_type: 'template.created',
  timestamp: '2024-05-26T16:59:47.237Z',
  data: { id: 1, slug: 'UwRU9ir5dvhSRY', name: 'Sample Document' },
};

const now = () => Math.floor(Date.now() / 1000);

// DocuSeal signs "<timestamp>.<raw body>" and sends "<timestamp>.<hex>"
function sign(body, timestamp = now(), secret = SECRET) {
  const hex = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `${timestamp}.${hex}`;
}

function send(rawBody, { signature = sign(rawBody), contentType = 'application/json' } = {}) {
  let req = request(app).post('/webhooks/docuseal').set('Content-Type', contentType);
  if (signature !== null) req = req.set('X-Docuseal-Signature', signature);
  return req.send(rawBody);
}

describe('DocuSeal webhook route', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('accepts a form.completed event with a valid signature', async () => {
    const res = await send(JSON.stringify(formCompleted));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith(
      'form.completed: submitter 1 <john.doe@example.com> on submission 12 (1 document(s))'
    );
  });

  it('accepts submission.completed and template.created events', async () => {
    expect((await send(JSON.stringify(submissionCompleted))).status).toBe(200);
    expect((await send(JSON.stringify(templateCreated))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('submission.completed: submission 1 (completed)');
    expect(logSpy).toHaveBeenCalledWith('template.created: template 1 "Sample Document"');
  });

  it('logs and accepts events it does not handle', async () => {
    const res = await send(JSON.stringify({ event_type: 'form.something_new', data: {} }));
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled DocuSeal event: form.something_new');
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    const raw = '{\n  "event_type": "form.viewed",\n  "data":   {"id": 3, "email": "zoë@example.com"}\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type', async () => {
    expect((await send(JSON.stringify(templateCreated), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects a missing or empty signature with 401', async () => {
    const raw = JSON.stringify(formCompleted);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { signature: '' })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    const raw = JSON.stringify(formCompleted);
    expect((await send(raw, { signature: sign(raw, now(), 'whsec_another') })).status).toBe(401);
  });

  it('uses the whole whsec_ secret: no prefix stripping or base64 decoding', async () => {
    const raw = JSON.stringify(formCompleted);
    const ts = now();
    const stripped = sign(raw, ts, SECRET.slice('whsec_'.length));
    const decoded = `${ts}.${crypto
      .createHmac('sha256', Buffer.from(SECRET.slice('whsec_'.length), 'base64'))
      .update(`${ts}.${raw}`)
      .digest('hex')}`;
    expect((await send(raw, { signature: stripped })).status).toBe(401);
    expect((await send(raw, { signature: decoded })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const raw = JSON.stringify(formCompleted);
    expect((await send(raw.replace('completed', 'declined'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects a signature whose timestamp was changed', async () => {
    const raw = JSON.stringify(formCompleted);
    const [ts, hex] = sign(raw).split('.');
    expect((await send(raw, { signature: `${Number(ts) + 1}.${hex}` })).status).toBe(401);
  });

  it('rejects a signature over the body alone', async () => {
    const raw = JSON.stringify(formCompleted);
    const hex = crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
    expect((await send(raw, { signature: `${now()}.${hex}` })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    const raw = JSON.stringify(formCompleted);
    const good = sign(raw);
    const [ts, hex] = good.split('.');
    const malformed = [
      hex, // no timestamp
      `${ts}`, // no signature
      `${ts}:${hex}`, // wrong separator
      `t=${ts}.${hex}`, // non-digit timestamp
      `-${ts}.${hex}`, // signed number
      `${ts}.${hex.toUpperCase()}`, // uppercase hex
      `${ts}.${hex.slice(0, -1)}`, // short
      `${ts}.${hex}0`, // long
      `${ts}.${hex}.${hex}`, // extra part
      `${ts}.${Buffer.from(hex, 'hex').toString('base64')}`, // base64
    ];
    for (const signature of malformed) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('applies no timestamp window by default', async () => {
    const raw = JSON.stringify(formCompleted);
    expect((await send(raw, { signature: sign(raw, now() - 86400) })).status).toBe(200);
    expect((await send(raw, { signature: sign(raw, 1700000000) })).status).toBe(200);
  });

  it('treats DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS=0 as no window', async () => {
    process.env.DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS = '0';
    try {
      const raw = JSON.stringify(formCompleted);
      expect((await send(raw, { signature: sign(raw, now() - 86400) })).status).toBe(200);
    } finally {
      delete process.env.DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS;
    }
  });

  it('with DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS=300, rejects stale or future timestamps', async () => {
    process.env.DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS = '300';
    try {
      const raw = JSON.stringify(formCompleted);
      expect((await send(raw, { signature: sign(raw, now() - 301) })).status).toBe(401);
      expect((await send(raw, { signature: sign(raw, now() + 301) })).status).toBe(401);
      expect((await send(raw, { signature: sign(raw, now() - 240) })).status).toBe(200);
    } finally {
      delete process.env.DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS;
    }
  });

  it('returns 400 for invalid JSON with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
  });

  it('returns 400 when the body is not { event_type, data }', async () => {
    for (const raw of ['null', '[1,2]', '42', '{"data":{}}', '{"event_type":"form.viewed"}', '{"event_type":7,"data":{}}']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    const weird = { event_type: 'form.declined', data: { id: { x: 1 }, email: 5, decline_reason: [], documents: 'x' } };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
  });

  it('returns 500 when the secret is not configured', async () => {
    delete process.env.DOCUSEAL_WEBHOOK_SECRET;
    try {
      expect((await send(JSON.stringify(formCompleted))).status).toBe(500);
    } finally {
      process.env.DOCUSEAL_WEBHOOK_SECRET = SECRET;
    }
  });
});

describe('verifyDocusealSignature', () => {
  it('checks the timestamp only when a tolerance is given', () => {
    const body = Buffer.from('{"event_type":"form.viewed","data":{}}');
    const header = sign(body.toString(), 1700000000);
    const at = (nowSeconds, toleranceSeconds) => verifyDocusealSignature(body, header, SECRET, { nowSeconds, toleranceSeconds });
    expect(at(1700000000, 300)).toEqual({ valid: true });
    expect(at(1700000300, 300).valid).toBe(true);
    expect(at(1700000301, 300).error).toBe('Timestamp outside the tolerance window');
    expect(at(1700000301, 0)).toEqual({ valid: true });
    expect(verifyDocusealSignature(body, header, SECRET, { nowSeconds: 1800000000 })).toEqual({ valid: true });
    expect(verifyDocusealSignature(body, undefined, SECRET).error).toBe('Missing signature header');
    expect(verifyDocusealSignature(body, ['a'], SECRET).valid).toBe(false);
  });
});
