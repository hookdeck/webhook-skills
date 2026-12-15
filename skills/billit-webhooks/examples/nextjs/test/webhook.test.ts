import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

const secret = 'test_billit_webhook_secret';
process.env.BILLIT_WEBHOOK_SECRET = secret;
delete process.env.BILLIT_WEBHOOK_TOLERANCE_SECONDS;

import {
  POST,
  parseBillitSignature,
  verifyBillitSignature,
  isTimestampFresh,
  describeBillitEvent,
} from '../app/webhooks/billit/route';

// Documented Message webhook ("Sent" status update)
const messagePayload = {
  UpdatedEntityID: 1127664,
  UpdatedEntityType: 'Message',
  WebhookUpdateTypeTC: 'U',
  EntityDetail: {
    OrderMessage: {
      OrderID: 2816799,
      FileID: '4809a574-3887-411b-9792-66e0be48d99c',
      CreationDate: '2026-06-30T16:52:06.21',
      TransportType: 'Peppol',
      Success: true,
      Trials: 0,
      Destination: '0225:127362116_DEMO',
      MessageDirection: 'Outgoing',
    },
    AdditionalMessageInformation: { EInvoiceFlowState: 'Sent' },
  },
};
const body = JSON.stringify(messagePayload);

const nowSeconds = () => String(Math.floor(Date.now() / 1000));

/** hex(HMAC-SHA256(secret, "<t>." + rawBody)) */
function sign(rawBody: string, timestamp: string, key = secret): string {
  return crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), Buffer.from(rawBody)]))
    .digest('hex');
}

function header(rawBody: string, timestamp = nowSeconds(), key = secret): string {
  return `t=${timestamp},s=${sign(rawBody, timestamp, key)}`;
}

function makeRequest(rawBody: string, signatureHeader?: string | null): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const value = signatureHeader === undefined ? header(rawBody) : signatureHeader;
  if (value !== null) headers['billit-signature'] = value;
  return new NextRequest('http://localhost:3000/webhooks/billit', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

describe('parseBillitSignature', () => {
  it('splits on "," and then on the first "="', () => {
    expect(parseBillitSignature('t=1657133145,s=abc')).toEqual({ timestamp: '1657133145', signatures: ['abc'] });
  });

  it('rejects missing parts', () => {
    expect(parseBillitSignature(null)).toBeNull();
    expect(parseBillitSignature('')).toBeNull();
    expect(parseBillitSignature('s=abc')).toBeNull();
    expect(parseBillitSignature('t=1657133145')).toBeNull();
    expect(parseBillitSignature('t=abc,s=abc')).toBeNull();
  });
});

describe('verifyBillitSignature', () => {
  const ts = '1657133145';
  const raw = Buffer.from(body);

  it('accepts a valid signature', () => {
    expect(verifyBillitSignature(raw, header(body, ts), secret)).toBe(true);
  });

  it('rejects another secret, body or timestamp', () => {
    expect(verifyBillitSignature(raw, header(body, ts, 'wrong_secret'), secret)).toBe(false);
    expect(verifyBillitSignature(Buffer.from('{}'), header(body, ts), secret)).toBe(false);
    expect(verifyBillitSignature(raw, `t=1657133146,s=${sign(body, ts)}`, secret)).toBe(false);
  });

  it('rejects missing values', () => {
    expect(verifyBillitSignature(raw, null, secret)).toBe(false);
    expect(verifyBillitSignature(raw, '', secret)).toBe(false);
    expect(verifyBillitSignature(raw, header(body, ts), undefined)).toBe(false);
  });

  it('rejects malformed signatures without throwing', () => {
    const sig = sign(body, ts);
    expect(verifyBillitSignature(raw, `t=${ts},s=${sig.slice(0, -1)}`, secret)).toBe(false);
    expect(verifyBillitSignature(raw, `t=${ts},s=${sig}00`, secret)).toBe(false);
    expect(verifyBillitSignature(raw, `t=${ts},s=${sig.slice(0, 63)}g`, secret)).toBe(false);
    expect(verifyBillitSignature(raw, `t=${ts},s=sha256=${sig}`, secret)).toBe(false);
    expect(verifyBillitSignature(raw, `t=${ts},s=`, secret)).toBe(false);
    expect(verifyBillitSignature(raw, sig, secret)).toBe(false);
  });

  it('accepts uppercase hex, a space after the comma, and several s= values', () => {
    const sig = sign(body, ts);
    expect(verifyBillitSignature(raw, `t=${ts},s=${sig.toUpperCase()}`, secret)).toBe(true);
    expect(verifyBillitSignature(raw, `t=${ts}, s=${sig}`, secret)).toBe(true);
    expect(verifyBillitSignature(raw, `t=${ts},s=${'0'.repeat(64)},s=${sig}`, secret)).toBe(true);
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
    expect(isTimestampFresh(String(now - 301), 300, now)).toBe(false);
    expect(isTimestampFresh('not-a-number', 300, now)).toBe(false);
  });
});

describe('describeBillitEvent', () => {
  it('reads the documented Message payload', () => {
    expect(describeBillitEvent(messagePayload)).toEqual({
      entityType: 'Message',
      updateType: 'U',
      entityId: 1127664,
      orderId: 2816799,
      flowState: 'Sent',
    });
  });
});

describe('POST /webhooks/billit', () => {
  it('returns 200 for a valid webhook', async () => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it('verifies bodies that would not survive re-serialization', async () => {
    const raw = '{ "UpdatedEntityID": 1,  "UpdatedEntityType": "Message", "WebhookUpdateTypeTC": "I", "Note": "Liège" }';
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  it('accepts old timestamps by default (retries and replays)', async () => {
    const res = await POST(makeRequest(body, header(body, '1657133145')));
    expect(res.status).toBe(200);
  });

  it('returns 401 for a tampered body', async () => {
    const res = await POST(makeRequest(body.replace('Sent', 'Refused'), header(body)));
    expect(res.status).toBe(401);
  });

  it('returns 401 for the wrong secret', async () => {
    const res = await POST(makeRequest(body, header(body, nowSeconds(), 'wrong_secret')));
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed header', async () => {
    const res = await POST(makeRequest(body, 'not-a-signature'));
    expect(res.status).toBe(401);
  });

  it('returns 401 when the Billit-Signature header is missing', async () => {
    const res = await POST(makeRequest(body, null));
    expect(res.status).toBe(401);
  });

  it('returns 400 for a signed body that is not JSON', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
  });

  it.each([
    ['Order', 'I'], ['Order', 'U'], ['Order', 'D'],
    ['Message', 'I'], ['Message', 'U'], ['Something', 'I'],
  ])('acknowledges %s/%s', async (entityType, updateType) => {
    const raw = JSON.stringify({ ...messagePayload, UpdatedEntityType: entityType, WebhookUpdateTypeTC: updateType });
    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(200);
  });

  describe('with a tolerance configured', () => {
    beforeAll(() => { process.env.BILLIT_WEBHOOK_TOLERANCE_SECONDS = '300'; });
    afterAll(() => { delete process.env.BILLIT_WEBHOOK_TOLERANCE_SECONDS; });

    it('accepts a fresh timestamp', async () => {
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(200);
    });

    it('rejects a stale timestamp even when correctly signed', async () => {
      const stale = String(Math.floor(Date.now() / 1000) - 3600);
      const res = await POST(makeRequest(body, header(body, stale)));
      expect(res.status).toBe(401);
    });
  });
});
