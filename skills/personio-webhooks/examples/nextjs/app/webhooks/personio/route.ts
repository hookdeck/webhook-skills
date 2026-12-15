// Generated with: personio-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// Each signature entry is the lowercase hex of a 32-byte HMAC-SHA256 digest
const HEX64 = /^[0-9a-f]{64}$/;

// X-Personio-Webhook-Timestamp: ISO-8601 UTC, seconds precision, `Z` suffix
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/**
 * Verify a Personio webhook signature.
 *
 * Each entry of X-Personio-Webhook-Signature (comma-separated; two during a
 * secret rotation) is hex(HMAC-SHA256(secret, `${timestamp}.${rawBody}`)).
 * The request is authentic if ANY entry matches. The secret is the HMAC key
 * verbatim (no decoding).
 */
export function verifyPersonioSignature(
  rawBody: Buffer,
  signatureHeader: string | null | undefined,
  timestamp: string | null | undefined,
  secret: string | undefined
): boolean {
  if (!signatureHeader || !timestamp || !secret) {
    return false;
  }

  // Build the signed message as bytes: timestamp + '.' + raw body
  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.', 'utf8'), rawBody]))
    .digest(); // 32 bytes

  return signatureHeader.split(',').some((entry) => {
    // Validate the format before decoding; malformed entries never match
    if (!HEX64.test(entry)) return false;
    try {
      // Both buffers are 32 bytes here
      return crypto.timingSafeEqual(Buffer.from(entry, 'hex'), expected);
    } catch {
      return false;
    }
  });
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 */
export function isTimestampFresh(
  timestamp: string | null | undefined,
  toleranceSeconds: number | undefined,
  now: number = Date.now()
): boolean {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (typeof timestamp !== 'string' || !ISO_UTC.test(timestamp)) {
    return false;
  }
  const sentAt = Date.parse(timestamp);
  if (Number.isNaN(sentAt)) {
    return false;
  }
  return Math.abs(now - sentAt) <= toleranceSeconds * 1000;
}

export async function POST(request: NextRequest) {
  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signatureHeader = request.headers.get('x-personio-webhook-signature');
  const timestamp = request.headers.get('x-personio-webhook-timestamp');

  // Verify the signature before trusting the payload
  if (!verifyPersonioSignature(rawBody, signatureHeader, timestamp, process.env.PERSONIO_WEBHOOK_SECRET)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (!isTimestampFresh(timestamp, Number(process.env.PERSONIO_WEBHOOK_TOLERANCE_SECONDS))) {
    console.error('Webhook timestamp outside tolerance');
    return NextResponse.json({ error: 'Timestamp outside tolerance' }, { status: 401 });
  }

  // Parse only after verification
  let event: any;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const { event_name, company_id, occurred_at } = event;
  const payload = event.payload ?? {};
  console.log(`Received ${event_name} for company ${company_id} at ${occurred_at}`);

  // Payloads are thin (IDs only): fetch the full record from the Personio API.
  // Respond within 3 seconds; move slow work to a queue.
  switch (event_name) {
    case 'person.created':
      console.log(`Person created: ${payload.person?.id}`);
      break;

    case 'person.updated':
      console.log(`Person updated: ${payload.person?.id}`);
      break;

    case 'employment.created':
      console.log(`Employment created for person ${payload.employment?.person_id}`);
      break;

    case 'employment.updated':
      console.log(`Employment updated for person ${payload.employment?.person_id}`);
      break;

    case 'ping':
      // Sent by POST /v2/webhooks/{id}/ping
      console.log('Ping received');
      break;

    default:
      // person.deleted, employment.*, absence-period.*, attendance-period.*,
      // document.* and anything new
      console.log(`Unhandled event type: ${event_name}`);
  }

  return NextResponse.json({ received: true });
}
