import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/docuseal/route';
import { verifyDocusealSignature } from '../lib/docuseal';

// DocuSeal secrets are 'whsec_' + base64 of 24 random bytes, used WHOLE as the HMAC key.
// This synthetic one is 'whsec_' + base64('docuseal-test-secret-key').
const SECRET = 'whsec_ZG9jdXNlYWwtdGVzdC1zZWNyZXQta2V5';

// Payloads trimmed from the examples in DocuSeal's webhook API reference
const formCompleted = {
  event_type: 'form.completed',
  timestamp: '2023-09-24T13:48:36Z',
  data: {
    id: 1,
    submission_id: 12,
    email: 'john.doe@example.com',
    status: 'completed',
    documents: [{ name: 'sample-document', url: 'https://docuseal.com/file/eyJfcmFpbHMiOnsib/sample-document.pdf' }],
  },
};
const submissionCompleted = {
  event_type: 'submission.completed',
  timestamp: '2024-05-26T17:40:01.518Z',
  data: { id: 1, name: 'Sample Submission', status: 'completed', submitters: [] },
};

const now = () => Math.floor(Date.now() / 1000);

// DocuSeal signs "<timestamp>.<raw body>" and sends "<timestamp>.<hex>"
function sign(body: string, timestamp = now(), secret = SECRET) {
  return `${timestamp}.${crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

interface Options {
  signature?: string | null;
  contentType?: string;
}

function send(body: string, { signature = sign(body), contentType = 'application/json' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (signature !== null) headers['x-docuseal-signature'] = signature;
  return POST(new NextRequest('http://localhost:3000/webhooks/docuseal', { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.DOCUSEAL_WEBHOOK_SECRET = SECRET;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.DOCUSEAL_WEBHOOK_SECRET = SECRET;
  delete process.env.DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS;
});

describe('DocuSeal webhook route', () => {
  it('accepts a form.completed event with a valid signature', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(JSON.stringify(formCompleted));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith('form.completed: submitter 1 <john.doe@example.com> on submission 12 (1 document(s))');
  });

  it('accepts a submission.completed event', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(submissionCompleted))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('submission.completed: submission 1 (completed)');
  });

  it('logs and accepts events it does not handle', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify({ event_type: 'form.something_new', data: {} }))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Unhandled DocuSeal event: form.something_new');
  });

  it('verifies the exact bytes received and accepts any content type', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = '{\n  "event_type": "form.viewed",\n  "data":   {"id": 3, "email": "zoë@example.com"}\n}';
    expect((await send(raw)).status).toBe(200);
    expect((await send(raw, { contentType: 'text/plain' })).status).toBe(200);
  });

  it('rejects a missing or empty signature with 401', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(formCompleted);
    expect((await send(raw, { signature: null })).status).toBe(401);
    expect((await send(raw, { signature: '' })).status).toBe(401);
  });

  it('rejects a wrong secret, a stripped prefix and a base64-decoded key', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(formCompleted);
    const ts = now();
    const bare = SECRET.slice('whsec_'.length);
    const decoded = crypto.createHmac('sha256', Buffer.from(bare, 'base64')).update(`${ts}.${raw}`).digest('hex');
    expect((await send(raw, { signature: sign(raw, ts, 'whsec_another') })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, ts, bare) })).status).toBe(401);
    expect((await send(raw, { signature: `${ts}.${decoded}` })).status).toBe(401);
  });

  it('rejects a tampered body or timestamp', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(formCompleted);
    const good = sign(raw);
    const [ts, hex] = good.split('.');
    expect((await send(raw.replace('completed', 'declined'), { signature: good })).status).toBe(401);
    expect((await send(raw, { signature: `${Number(ts) + 1}.${hex}` })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(formCompleted);
    const [ts, hex] = sign(raw).split('.');
    const malformed = [
      hex,
      `${ts}`,
      `${ts}:${hex}`,
      `t=${ts}.${hex}`,
      `${ts}.${hex.toUpperCase()}`,
      `${ts}.${hex.slice(0, -1)}`,
      `${ts}.${hex}0`,
      `${ts}.${hex}.${hex}`,
    ];
    for (const signature of malformed) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('applies no timestamp window by default, or with DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS=0', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = JSON.stringify(formCompleted);
    expect((await send(raw, { signature: sign(raw, now() - 86400) })).status).toBe(200);
    process.env.DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS = '0';
    expect((await send(raw, { signature: sign(raw, now() - 86400) })).status).toBe(200);
  });

  it('with DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS=300, rejects stale or future timestamps', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    process.env.DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS = '300';
    const raw = JSON.stringify(formCompleted);
    expect((await send(raw, { signature: sign(raw, now() - 301) })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, now() + 301) })).status).toBe(401);
    expect((await send(raw, { signature: sign(raw, now() - 240) })).status).toBe(200);
  });

  it('returns 400 for invalid JSON or a body that is not { event_type, data }', async () => {
    for (const raw of ['not json', 'null', '[1,2]', '{"data":{}}', '{"event_type":"form.viewed"}']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const weird = { event_type: 'form.declined', data: { id: { x: 1 }, email: 5, decline_reason: [], documents: 'x' } };
    expect((await send(JSON.stringify(weird))).status).toBe(200);
  });

  it('returns 500 when the secret is not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.DOCUSEAL_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(formCompleted))).status).toBe(500);
  });
});

describe('verifyDocusealSignature', () => {
  it('checks the timestamp only when a tolerance is given', () => {
    const body = Buffer.from('{"event_type":"form.viewed","data":{}}');
    const header = sign(body.toString(), 1700000000);
    const at = (nowSeconds: number, toleranceSeconds: number) =>
      verifyDocusealSignature(body, header, SECRET, { nowSeconds, toleranceSeconds });
    expect(at(1700000000, 300)).toEqual({ valid: true });
    expect(at(1700000300, 300).valid).toBe(true);
    expect(at(1700000301, 300).error).toBe('Timestamp outside the tolerance window');
    expect(at(1700000301, 0)).toEqual({ valid: true });
    expect(verifyDocusealSignature(body, header, SECRET, { nowSeconds: 1800000000 })).toEqual({ valid: true });
    expect(verifyDocusealSignature(body, null, SECRET).error).toBe('Missing signature header');
  });
});
