// Generated with: pinwheel-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// x-pinwheel-signature is "v2=" followed by the hex of a 32-byte digest
const SIG_RE = /^v2=[0-9a-fA-F]{64}$/;

/**
 * Verify a Pinwheel webhook signature.
 *
 * "v2=" + hex(HMAC-SHA256(API secret, "v2:" + x-timestamp + ":" + raw body))
 */
export function verifyPinwheelSignature(
  rawBody: Buffer,
  signature: string | null,
  timestamp: string | null,
  apiSecret: string | undefined
): boolean {
  if (!signature || !timestamp || !apiSecret || !SIG_RE.test(signature)) {
    return false;
  }

  // Build the signed message as bytes; the header value is used exactly as received
  const message = Buffer.concat([
    Buffer.from('v2:', 'utf8'),
    Buffer.from(timestamp, 'latin1'),
    Buffer.from(':', 'utf8'),
    rawBody,
  ]);
  const expected = crypto
    .createHmac('sha256', Buffer.from(apiSecret, 'utf8'))
    .update(message)
    .digest();

  // Safe to decode: the format (64 hex characters) was checked above
  const received = Buffer.from(signature.slice(3), 'hex');
  try {
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  } catch {
    return false;
  }
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * x-timestamp is Unix SECONDS.
 */
export function isTimestampFresh(
  timestamp: string,
  toleranceSeconds: number | undefined,
  nowSeconds: number = Date.now() / 1000
): boolean {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (!/^\d+$/.test(timestamp)) {
    return false;
  }
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}

export async function POST(request: NextRequest) {
  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get('x-pinwheel-signature');
  const timestamp = request.headers.get('x-timestamp');

  // Verify the signature before trusting the payload
  if (!verifyPinwheelSignature(rawBody, signature, timestamp, process.env.PINWHEEL_WEBHOOK_SECRET)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (!isTimestampFresh(timestamp ?? '', Number(process.env.PINWHEEL_WEBHOOK_TOLERANCE_SECONDS))) {
    console.error('Webhook timestamp outside tolerance');
    return NextResponse.json({ error: 'Timestamp outside tolerance' }, { status: 401 });
  }

  // Parse only after verification
  let body: any;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (body === null || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const event: string | undefined = body.event;
  const payload: any = body.payload ?? {};
  // event_id is unique per event: use it to deduplicate (delivery is at least once)
  console.log(`Received ${event} (event_id ${body.event_id}) for account ${payload.account_id}`);

  // Job events report success, error or pending (a final event follows within 24h)
  if (payload.outcome && payload.outcome !== 'success') {
    console.log(`Job outcome: ${payload.outcome}`, payload.error_code ?? '');
  }

  switch (event) {
    case 'account.added':
      // Store account_id against your user (end_user_id)
      console.log(`Account ${payload.account_id} added on ${payload.platform_name}`);
      break;

    case 'direct_deposit_switch.added':
      // params.action is full_switch or partial_switch
      console.log(`Direct deposit switch ${payload.outcome} (${payload.params?.action ?? 'unknown action'})`);
      break;

    case 'income.added':
      // Next, call Get Income for payload.account_id
      console.log(`Income data ready for account ${payload.account_id}`);
      break;

    case 'employment.added':
      // Next, call Get Employment for payload.account_id
      console.log(`Employment data ready for account ${payload.account_id}`);
      break;

    case 'paystubs.added':
      // payload.added / payload.deleted list paystub IDs
      console.log(`Paystubs added: ${(payload.added ?? []).length}, deleted: ${(payload.deleted ?? []).length}`);
      break;

    default:
      console.log(`Unhandled event type: ${event}`);
  }

  return NextResponse.json({ received: true });
}
