import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

// Finch webhook secrets are base64; the HMAC key is the decoded bytes.
// This is the secret from Finch's published SDK test vector.
const SECRET = '5WbX5kEWLlfzsGNjH64I8lOOqUB6e8FH';
process.env.FINCH_WEBHOOK_SECRET = SECRET;
delete process.env.FINCH_WEBHOOK_TOLERANCE_SECONDS;

import {
  POST,
  verifyFinchSignature,
  decodeFinchSecret,
  isTimestampFresh,
} from '../app/webhooks/finch/route';

// Published test vector (Finch SDK tests, finch-api-node tests/api-resources/webhooks.test.ts)
const VECTOR = {
  body: '{"company_id":"720be419-0293-4d32-a707-32179b0827ab"}',
  eventId: 'msg_2Lh9KRb0pzN4LePd3XiA4v12Axj',
  timestamp: '1676312382',
  signature: 'm7y0TV2C+hlHxU42wCieApTSTaA8/047OAplBqxIV/s=',
};

// Doc example payload (account.updated)
const accountPayload = {
  company_id: '720be419-0293-4d32-a707-32179b0827ab',
  account_id: 'fa872170-b49d-4fb5-aa39-fb1515db0925',
  connection_id: '0057d3d2-fb43-4815-9f71-01ba4862d09f',
  event_type: 'account.updated',
  data: { status: 'connected', authentication_method: 'assisted' },
  entity_id: '61a9f5ba-95be-465d-a19b-34e19a07dd1c',
};
const body = JSON.stringify(accountPayload);

/** base64(HMAC-SHA256(base64decode(secret), "eventId.timestamp.body")) */
function sign(rawBody: string, eventId: string, timestamp: string, secret = SECRET): string {
  return crypto
    .createHmac('sha256', Buffer.from(secret, 'base64'))
    .update(Buffer.concat([Buffer.from(`${eventId}.${timestamp}.`), Buffer.from(rawBody)]))
    .digest('base64');
}

const nowSeconds = () => String(Math.floor(Date.now() / 1000));

function makeRequest(
  rawBody: string,
  opts: { eventId?: string | null; timestamp?: string | null; signature?: string | null } = {}
): NextRequest {
  const eventId = opts.eventId === undefined ? 'msg_test_123' : opts.eventId;
  const timestamp = opts.timestamp === undefined ? nowSeconds() : opts.timestamp;
  const signature = opts.signature === undefined
    ? `v1,${sign(rawBody, eventId ?? '', timestamp ?? '')}`
    : opts.signature;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (eventId !== null) headers['finch-event-id'] = eventId;
  if (timestamp !== null) headers['finch-timestamp'] = timestamp;
  if (signature !== null) headers['finch-signature'] = signature;
  return new NextRequest('http://localhost:3000/webhooks/finch', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('verifyFinchSignature', () => {
  const id = 'msg_abc';
  const ts = '1700000000';
  const raw = Buffer.from(body);

  it('matches the published test vector', () => {
    expect(
      verifyFinchSignature(Buffer.from(VECTOR.body), VECTOR.eventId, VECTOR.timestamp, `v1,${VECTOR.signature}`, SECRET)
    ).toBe(true);
  });

  it('accepts a valid signature', () => {
    expect(verifyFinchSignature(raw, id, ts, `v1,${sign(body, id, ts)}`, SECRET)).toBe(true);
  });

  it('accepts a whsec_-prefixed secret', () => {
    expect(verifyFinchSignature(raw, id, ts, `v1,${sign(body, id, ts)}`, `whsec_${SECRET}`)).toBe(true);
  });

  it('accepts any matching v1 entry (secret rotation)', () => {
    const other = sign(body, id, ts, Buffer.from('another-secret-key').toString('base64'));
    expect(verifyFinchSignature(raw, id, ts, `v1,${other} v1,${sign(body, id, ts)}`, SECRET)).toBe(true);
  });

  it('ignores entries with other versions', () => {
    expect(verifyFinchSignature(raw, id, ts, `v2,${sign(body, id, ts)}`, SECRET)).toBe(false);
  });

  it('rejects a tampered body, event id or timestamp', () => {
    const header = `v1,${sign(body, id, ts)}`;
    expect(verifyFinchSignature(Buffer.from('{}'), id, ts, header, SECRET)).toBe(false);
    expect(verifyFinchSignature(raw, 'msg_other', ts, header, SECRET)).toBe(false);
    expect(verifyFinchSignature(raw, id, '1700000001', header, SECRET)).toBe(false);
  });

  it('rejects a signature made with another secret', () => {
    const wrong = Buffer.from('wrong-secret-bytes').toString('base64');
    expect(verifyFinchSignature(raw, id, ts, `v1,${sign(body, id, ts, wrong)}`, SECRET)).toBe(false);
  });

  it('rejects missing headers or secret', () => {
    const header = `v1,${sign(body, id, ts)}`;
    expect(verifyFinchSignature(raw, id, ts, null, SECRET)).toBe(false);
    expect(verifyFinchSignature(raw, id, ts, '', SECRET)).toBe(false);
    expect(verifyFinchSignature(raw, null, ts, header, SECRET)).toBe(false);
    expect(verifyFinchSignature(raw, id, null, header, SECRET)).toBe(false);
    expect(verifyFinchSignature(raw, id, ts, header, undefined)).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, id, ts);
    for (const header of [
      sig,
      `v1,${sig.slice(0, -1)}`,
      `v1,${sig.replace(/=$/, '')}`,
      `v1,${sig.slice(0, 43)}!`,
      `v1,${sig}${sig}`,
      `v1,${sig.toLowerCase()}`,
      `v1 ${sig}`,
      'v1,',
      ' ',
    ]) {
      expect(verifyFinchSignature(raw, id, ts, header, SECRET)).toBe(false);
    }
  });

  it('rejects a secret that is not base64', () => {
    expect(decodeFinchSecret('not base64!')).toBeNull();
    expect(decodeFinchSecret('whsec_')).toBeNull();
    expect(verifyFinchSignature(raw, id, ts, `v1,${sign(body, id, ts)}`, 'not base64!')).toBe(false);
  });
});

describe('isTimestampFresh', () => {
  const now = 1700000000;

  it('is off by default', () => {
    expect(isTimestampFresh('1', undefined, now)).toBe(true);
    expect(isTimestampFresh('1', 0, now)).toBe(true);
    expect(isTimestampFresh('1', NaN, now)).toBe(true);
  });

  it('uses seconds when enabled', () => {
    expect(isTimestampFresh(String(now - 299), 300, now)).toBe(true);
    expect(isTimestampFresh(String(now + 299), 300, now)).toBe(true);
    expect(isTimestampFresh(String(now - 301), 300, now)).toBe(false);
    expect(isTimestampFresh('not-a-number', 300, now)).toBe(false);
  });
});

describe('POST /webhooks/finch', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('accepts the published test vector (old timestamp, tolerance off)', async () => {
    const res = await POST(makeRequest(VECTOR.body, {
      eventId: VECTOR.eventId,
      timestamp: VECTOR.timestamp,
      signature: `v1,${VECTOR.signature}`,
    }));
    expect(res.status).toBe(200);
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "event_type": "directory.updated",  "data": { "individual_id": "x" }, "note": "héllo" }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await POST(makeRequest(body.replace('connected', 'reauth'), {
      signature: `v1,${sign(body, 'msg_test_123', nowSeconds())}`,
    }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a signature made with the wrong secret', async () => {
    const ts = nowSeconds();
    const wrong = Buffer.from('wrong-secret-bytes').toString('base64');
    const res = await POST(makeRequest(body, { timestamp: ts, signature: `v1,${sign(body, 'msg_test_123', ts, wrong)}` }));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed signature', async () => {
    const res = await POST(makeRequest(body, { signature: 'v1,not-base64' }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when Finch-Signature is missing', async () => {
    const res = await POST(makeRequest(body, { signature: null }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when Finch-Event-Id is missing', async () => {
    const res = await POST(makeRequest(body, { eventId: null }));
    expect(res.status).toBe(401);
  });

  it('returns 401 when Finch-Timestamp is missing', async () => {
    const res = await POST(makeRequest(body, { timestamp: null }));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
  });

  it.each([
    'account.updated',
    'job.initial_data_sync_org.succeeded',
    'job.initial_data_sync_payroll.succeeded',
    'job.data_sync_all.completed',
    'job.benefit_enroll.completed',
    'company.updated',
    'directory.created',
    'employment.updated',
    'individual.deleted',
    'payment.created',
    'pay_statement.created',
    'test',
    'something.new',
  ])('acknowledges %s', async (eventType) => {
    const res = await POST(makeRequest(JSON.stringify({ ...accountPayload, event_type: eventType })));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.FINCH_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.FINCH_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const res = await POST(makeRequest(body, { timestamp: String(Math.floor(Date.now() / 1000) - 3600) }));
      expect(res.status).toBe(401);
    });
  });
});
