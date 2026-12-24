import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

// after() needs a running Next.js server: here it runs its work at once
vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: (work: () => void) => work() }));

import { POST } from '../app/webhooks/carbium/route';

// Not a real secret: whsec_ plus the base64 of a fixed text
const secretFor = (text: string) => 'whsec_' + Buffer.from(text).toString('base64');
const SECRET = secretFor('carbium example signing key');

const now = () => Math.floor(Date.now() / 1000);

// The three headers of a delivery, signed by hand with crypto and not with the package under test:
// v1,<base64 HMAC-SHA256 of `${id}.${ts}.${body}`>, keyed with the decoded base64 after whsec_
function sign(body: string, { id = 'evt_1', ts = now(), secrets = [SECRET] } = {}): Record<string, string> {
  const entries = secrets.map((secret) => {
    const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
    return 'v1,' + crypto.createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64');
  });
  return { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': entries.join(' ') };
}

const transaction = (err: unknown = null) => ({
  slot: 485311810,
  blockTime: 1798097000,
  indexWithinBlock: 412,
  transaction: { signatures: ['5h6xSig'], message: { accountKeys: ['Payer'], instructions: [] } },
  meta: { err, fee: 5000, preBalances: [10], postBalances: [5], logMessages: ['Memo: café ✓'] },
  version: 0,
});
const short = { slot: 485311810, blockTime: null, indexWithinBlock: 3, signature: '5h6xSig', err: null, status: { Ok: null }, truncated: true };
const test64 = { slot: 0, blockTime: 1798097000, indexWithinBlock: 0, signature: '1'.repeat(64), err: null, status: { Ok: null }, test: true };

describe('Carbium webhook route', () => {
  const post = (body: string, headers: Record<string, string> = {}) =>
    POST(new NextRequest('http://localhost:3000/webhooks/carbium', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body }));
  let log: MockInstance;

  beforeEach(() => {
    process.env.CARBIUM_WEBHOOK_SECRET = SECRET;
    delete process.env.CARBIUM_WEBHOOK_TOLERANCE_SECONDS;
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => log.mockRestore());

  it.each([
    ['a finalized transaction', transaction(), 'Transaction 5h6xSig in slot 485311810: succeeded (evt_1)'],
    ['a failed transaction', transaction({ InstructionError: [0, 'Custom'] }), 'Transaction 5h6xSig in slot 485311810: failed (evt_1)'],
    ['the short form', short, 'Large transaction 5h6xSig in slot 485311810: succeeded (evt_1)'],
    ['a test delivery', test64, 'Test delivery evt_1'],
  ])('accepts %s', async (_, item, line) => {
    const body = JSON.stringify([item]);
    const res = await post(body, sign(body));
    expect(res.status).toBe(200);
    expect(log.mock.calls).toEqual([[line]]);
  });

  it('rejects a delivery with one changed byte', async () => {
    const body = JSON.stringify([transaction()]);
    const changed = body.replace('"fee":5000', '"fee":5001');
    expect(changed).not.toBe(body);
    expect((await post(changed, sign(body))).status).toBe(401);
    expect(log).not.toHaveBeenCalled();
  });

  it('accepts either signature while a rotated secret is still valid', async () => {
    const body = JSON.stringify([test64]);
    const other = secretFor('another signing key');
    expect((await post(body, sign(body, { secrets: [other, SECRET] }))).status).toBe(200);
    expect((await post(body, sign(body, { secrets: [SECRET, other] }))).status).toBe(200);
    expect((await post(body, sign(body, { secrets: [other] }))).status).toBe(401);
  });

  it('rejects an id or a timestamp changed after signing', async () => {
    const body = JSON.stringify([test64]);
    const headers = sign(body);
    expect((await post(body, { ...headers, 'webhook-id': 'evt_2' })).status).toBe(401);
    expect((await post(body, { ...headers, 'webhook-timestamp': String(now() + 1) })).status).toBe(401);
  });

  it.each(['v1,', 'v1,AAAA', 'v2,AAAA', 'nonsense', 'v1,%%%'])('rejects the signature %s', async (signature) => {
    const body = JSON.stringify([test64]);
    expect((await post(body, { ...sign(body), 'webhook-signature': signature })).status).toBe(401);
  });

  it.each(['webhook-id', 'webhook-timestamp', 'webhook-signature'])('answers 400 without %s', async (name) => {
    const body = JSON.stringify([test64]);
    const headers = sign(body);
    delete headers[name];
    expect((await post(body, headers)).status).toBe(400);
  });

  it('accepts an old timestamp by default (the window is opt-in)', async () => {
    const body = JSON.stringify([test64]);
    expect((await post(body, sign(body, { ts: now() - 86400 }))).status).toBe(200);
  });

  it('applies the window when a tolerance is set', async () => {
    process.env.CARBIUM_WEBHOOK_TOLERANCE_SECONDS = '300';
    const body = JSON.stringify([test64]);
    expect((await post(body, sign(body, { ts: now() - 600 }))).status).toBe(401);
    expect((await post(body, sign(body))).status).toBe(200);
  });

  it.each(['0', 'abc', '-5'])('treats the tolerance %s as off', async (value) => {
    process.env.CARBIUM_WEBHOOK_TOLERANCE_SECONDS = value;
    const body = JSON.stringify([test64]);
    expect((await post(body, sign(body, { ts: now() - 86400 }))).status).toBe(200);
  });

  it.each(['not json', '{"slot":1}'])('answers 400 for the signed body %s', async (body) => {
    expect((await post(body, sign(body))).status).toBe(400);
  });

  it('answers 500 when the secret is missing or not a whsec_ value', async () => {
    const body = JSON.stringify([test64]);
    delete process.env.CARBIUM_WEBHOOK_SECRET;
    expect((await post(body, sign(body))).status).toBe(500);
    process.env.CARBIUM_WEBHOOK_SECRET = 'plain';
    expect((await post(body, sign(body))).status).toBe(500);
  });
});
