import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/teamtailor/route';
import { parseTeamtailorSignature, verifyTeamtailorSignature } from '../lib/teamtailor';

// Synthetic signature key: Teamtailor generates the real one when you add the webhook
const SECRET = 'test_teamtailor_signature_key';
const TIMESTAMP = '1701234567';

// Payloads based on the examples in Teamtailor's company webhooks docs
const candidateCreate = {
  payload: {
    event_name: 'candidate.create',
    data: { id: '42', type: 'candidates', attributes: { 'first-name': 'Ada', 'last-name': 'Lovelace', email: 'ada@example.com' } },
  },
};
const jobUpdate = {
  payload: {
    event_name: 'job.update',
    data: { id: '2', type: 'jobs', attributes: { title: 'IT Designer 1', status: 'archived', 'company-name': 'Teamtailor' } },
  },
};
const applicationCreate = {
  payload: { event_name: 'job_application.create', data: { id: '1001', type: 'job-applications', attributes: {} } },
};
const auditEvent = {
  payload: {
    event_name: 'audit_event.create',
    id: 143,
    action: 'update',
    actor_label: 'Jane Doe',
    source_type: 'job',
    source_id: 42,
    timestamp: '2026-11-21T15:47:46.573+01:00',
  },
};

// v2: TT-Signature = base64("t=<t>,v2=" + hex(HMAC-SHA256(key, "<t>.<raw body>")))
function hexOf(body: string, { secret = SECRET, timestamp = TIMESTAMP } = {}) {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}
function sign(body: string, options: { secret?: string; timestamp?: string } = {}) {
  const timestamp = options.timestamp ?? TIMESTAMP;
  return Buffer.from(`t=${timestamp},v2=${hexOf(body, options)}`).toString('base64');
}
const b64 = (value: string) => Buffer.from(value).toString('base64');

interface Options {
  signature?: string | null;
  contentType?: string;
}

function send(body: string, { signature = sign(body), contentType = 'application/json' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (signature !== null) headers['tt-signature'] = signature;
  return POST(new NextRequest('http://localhost:3000/webhooks/teamtailor', { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.TEAMTAILOR_WEBHOOK_SECRET = SECRET;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.TEAMTAILOR_WEBHOOK_SECRET = SECRET;
});

describe('Teamtailor webhook route', () => {
  it('accepts a candidate.create event with a valid v2 signature', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(JSON.stringify(candidateCreate));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith('candidate.create: candidate 42 ada@example.com');
  });

  it('accepts job.update, job_application.create and audit_event.create', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(jobUpdate))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('job.update: job 2 "IT Designer 1" (archived)');
    expect((await send(JSON.stringify(applicationCreate))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('job_application.create: job application 1001');
    expect((await send(JSON.stringify(auditEvent))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('audit_event.create: update job 42 by Jane Doe');
  });

  it('decodes the documented v2 example header', () => {
    // From Teamtailor's docs (the hex there is shortened, so it is not a valid 64-character digest)
    const documented = 'dD0xNzAxMjM0NTY3LHYyPWFiY2RlZjEyMzQ1Njc4OTBhYmNkZWYxMjM0NTY3ODkwYWJjZGVmMTIzNDU2Nzg5MA==';
    expect(Buffer.from(documented, 'base64').toString()).toBe(
      't=1701234567,v2=abcdef1234567890abcdef1234567890abcdef1234567890'
    );
    expect(parseTeamtailorSignature(documented).valid).toBe(false);
    const full = b64(`t=1701234567,v2=${'ab'.repeat(32)}`);
    expect(parseTeamtailorSignature(full)).toEqual({ valid: true, timestamp: '1701234567', signature: 'ab'.repeat(32) });
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = '{\n  "payload": {"event_name": "candidate.update",   "data": {"id": "1", "attributes": {"email": "zoë@example.com ☃"}}}\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(candidateCreate), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('logs and accepts events it does not handle', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify({ payload: { event_name: 'something.new' } }))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Unhandled Teamtailor event: something.new');
  });

  it('rejects a missing signature with 401', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await send(JSON.stringify(candidateCreate), { signature: null })).status).toBe(401);
  });

  it('rejects a signature made with the wrong key', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(candidateCreate);
    expect((await send(raw, { signature: sign(raw, { secret: 'another-key' }) })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(candidateCreate);
    expect((await send(raw.replace('ada@', 'eve@'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects a changed timestamp: it is part of the signed content', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(candidateCreate);
    expect((await send(raw, { signature: b64(`t=1701234568,v2=${hexOf(raw)}`) })).status).toBe(401);
  });

  it('rejects a v1 signature (HMAC of the resource id only)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(candidateCreate);
    const v1 = b64(crypto.createHmac('sha256', SECRET).update('42').digest('hex'));
    expect((await send(raw, { signature: v1 })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(candidateCreate);
    const hex = hexOf(raw);
    const good = sign(raw);
    const bad = [
      '',
      `t=${TIMESTAMP},v2=${hex}`,
      good.replace(/=+$/, ''),
      `${good}AAAA`,
      `${good.slice(0, 4)}*${good.slice(5)}`,
      `-${good.slice(1)}`,
      b64(`t=${TIMESTAMP},v2=${hex.toUpperCase()}`),
      b64(`t=${TIMESTAMP},v2=${hex.slice(0, -1)}`),
      b64(`t=${TIMESTAMP},v2=${hex}0`),
      b64(`v2=${hex},t=${TIMESTAMP}`),
      b64(`t=${TIMESTAMP}, v2=${hex}`),
      b64(`t=${TIMESTAMP},v1=${hex}`),
      b64(`t=-1,v2=${hex}`),
      b64(`t=12a,v2=${hex}`),
      b64(`t=,v2=${hex}`),
      b64(`t=${TIMESTAMP},v2=${hex}\n`),
    ];
    for (const signature of bad) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
  });

  it('returns 400 when the body is not an object with a payload object', async () => {
    for (const raw of ['null', '[1,2]', '42', '"text"', '{}', '{"payload":"x"}']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const weird = [
      { payload: { event_name: 'candidate.create', data: 'x' } },
      { payload: { event_name: 'job.update', data: { id: {}, attributes: [] } } },
      { payload: { event_name: 7 } },
      { payload: { event_name: 'audit_event.create', action: null, source_id: [] } },
    ];
    for (const body of weird) {
      expect((await send(JSON.stringify(body))).status).toBe(200);
    }
  });

  it('returns 500 when the signature key is not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.TEAMTAILOR_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(candidateCreate))).status).toBe(500);
  });
});

describe('parseTeamtailorSignature', () => {
  it('rejects non-canonical base64', () => {
    const good = b64(`t=${TIMESTAMP},v2=${'ab'.repeat(32)}`); // 80 bytes: ends with "="
    expect(parseTeamtailorSignature(good).valid).toBe(true);
    // The character before "=" carries 2 unused bits: setting them gives the same bytes
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const last = good.length - 2;
    const stray = good.slice(0, last) + alphabet[alphabet.indexOf(good[last]) | 1] + good.slice(last + 1);
    expect(stray).not.toBe(good);
    expect(Buffer.from(stray, 'base64').equals(Buffer.from(good, 'base64'))).toBe(true);
    expect(parseTeamtailorSignature(stray).valid).toBe(false);
    expect(verifyTeamtailorSignature(Buffer.from('{}'), sign('{}'), SECRET)).toEqual({ valid: true });
  });
});
