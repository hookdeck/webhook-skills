// Generated with: ahasend-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// Each webhook-signature entry is "v1," + the 44-char padded base64 of a 32-byte digest
const SIG_RE = /^[A-Za-z0-9+/]{43}=$/;

/**
 * Verify an AhaSend webhook (Standard Webhooks headers).
 *
 * webhook-signature holds space-separated "v1,<base64>" entries. Each is
 * base64(HMAC-SHA256(key, "<webhook-id>.<webhook-timestamp>.<raw body>")), where
 * the key is the WHOLE secret string as UTF-8, aha-whsec- (or aha-rsec-) prefix
 * included. Do not strip the prefix and do not base64-decode the secret.
 */
export function verifyAhaSendSignature(
  rawBody: Buffer,
  id: string | null | undefined,
  timestamp: string | null | undefined,
  signatureHeader: string | null | undefined,
  secret: string | null | undefined
): boolean {
  if (!id || !timestamp || !signatureHeader || !secret) {
    return false;
  }

  // Signed message as bytes: header values exactly as received (Headers values are
  // byte strings, so 'latin1' gives back the original bytes), then the raw body
  const signedContent = Buffer.concat([Buffer.from(`${id}.${timestamp}.`, 'latin1'), rawBody]);
  const expected = Buffer.from(
    crypto.createHmac('sha256', Buffer.from(secret, 'utf8')).update(signedContent).digest('base64'),
    'latin1'
  );

  // Accept the delivery if any v1 entry matches; skip other versions and malformed entries
  return signatureHeader.split(' ').some((entry) => {
    const comma = entry.indexOf(',');
    if (comma === -1 || entry.slice(0, comma) !== 'v1') return false;
    const signature = entry.slice(comma + 1);
    if (!SIG_RE.test(signature)) return false;
    const provided = Buffer.from(signature, 'latin1');
    if (provided.length !== expected.length) return false;
    try {
      return crypto.timingSafeEqual(provided, expected);
    } catch {
      return false;
    }
  });
}

/**
 * Optional replay protection, OFF by default. Hookdeck retries and replays resend
 * the original webhook-timestamp, so a fixed window would reject legitimate retries.
 * Set AHASEND_WEBHOOK_TOLERANCE_SECONDS to a positive whole number to opt in.
 */
export function isTimestampFresh(
  timestamp: string,
  toleranceSeconds: number,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): boolean {
  if (!toleranceSeconds || toleranceSeconds <= 0) return true;
  if (!/^\d+$/.test(timestamp)) return false;
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}

function toleranceSeconds(): number {
  const raw = (process.env.AHASEND_WEBHOOK_TOLERANCE_SECONDS ?? '').trim();
  return /^\d+$/.test(raw) ? Number(raw) : 0;
}

function isObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function POST(request: NextRequest) {
  const secret = process.env.AHASEND_WEBHOOK_SECRET;
  if (!secret) {
    console.error('AHASEND_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const id = request.headers.get('webhook-id');
  const timestamp = request.headers.get('webhook-timestamp');
  const signature = request.headers.get('webhook-signature');

  // Verify the signature before trusting the payload
  if (!verifyAhaSendSignature(rawBody, id, timestamp, signature, secret)) {
    console.error('AhaSend webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (!isTimestampFresh(timestamp as string, toleranceSeconds())) {
    console.error('AhaSend webhook timestamp outside tolerance');
    return NextResponse.json({ error: 'Timestamp outside tolerance' }, { status: 401 });
  }

  // Parse only after verification
  let event: unknown;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!isObject(event)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const data = isObject(event.data) ? event.data : {};
  // webhook-id identifies the delivery across retries: use it as the idempotency key.
  // The payload's webhook_id identifies the configured webhook, not the delivery.
  console.log(`Received ${event.type} (delivery ${id})`);

  switch (event.type) {
    case 'message.delivered':
      console.log(`Message ${data.id} delivered to ${data.recipient}`);
      break;

    case 'message.bounced':
      // delivery_attempt is present for a direct SMTP rejection, absent for an out-of-band bounce
      console.log(`Message ${data.id} bounced for ${data.recipient}`, data.delivery_attempt ?? '');
      break;

    case 'message.failed':
      console.log(`Message ${data.id} failed for ${data.recipient}`);
      break;

    case 'message.opened':
      console.log(`Message ${data.id} opened by ${data.recipient}`);
      break;

    case 'message.clicked':
      console.log(`Message ${data.id} link clicked by ${data.recipient}: ${data.url}`);
      break;

    case 'suppression.created':
      console.log(`Suppression created for ${data.recipient} (${data.reason})`);
      break;

    default:
      // Acknowledge every other verified event type (including new ones) with 2xx
      console.log(`Unhandled event type: ${event.type}`);
  }

  return NextResponse.json({ received: true });
}
