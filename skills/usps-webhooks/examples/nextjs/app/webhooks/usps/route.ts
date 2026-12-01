// Generated with: usps-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

/**
 * Verify a USPS webhook signature.
 *
 * USPS signs `timestamp + payload` (the envelope's `timestamp` field
 * concatenated with the raw, stringified `payload` field) with HMAC-SHA256
 * keyed on the subscription `secret`, and sends the Base64 digest in the
 * `X-HMAC` header (deprecated alias: `hmac-header`).
 */
export function verifyUspsSignature(
  timestamp: string,
  payload: string,
  hmacHeader: string | null,
  secret: string | undefined
): boolean {
  if (!hmacHeader || !secret) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(timestamp + payload)
    .digest('base64');
  try {
    return crypto.timingSafeEqual(Buffer.from(hmacHeader), Buffer.from(expected));
  } catch {
    return false; // buffer length mismatch = invalid
  }
}

interface UspsEnvelope {
  subscriptionId: string;
  subscriptionType: string;
  timestamp: string;
  payload: string;
  links?: unknown[];
}

// Warn once, not per request, when the subscription has no signing secret
let warnedNoSecret = false;
function warnNoSecretOnce() {
  if (warnedNoSecret) return;
  warnedNoSecret = true;
  console.warn(
    'USPS_WEBHOOK_SECRET is not set: USPS notifications are being processed with ' +
      'NO per-message verification. Restrict inbound traffic to the USPS source IP ' +
      'ranges, or recreate the subscription with a 32-char `secret`.'
  );
}

export async function POST(request: NextRequest) {
  // The signature covers two envelope *fields* (timestamp + payload), not the
  // raw body - we read and parse the body ourselves so nothing touches the
  // `payload` string before verification.
  const rawBody = await request.text();
  const hmacHeader =
    request.headers.get('x-hmac') ?? request.headers.get('hmac-header');
  const secret = process.env.USPS_WEBHOOK_SECRET;

  // Parse the envelope to read the signed fields (timestamp + payload).
  // The inner `payload` is used verbatim for verification - never re-serialize it.
  let envelope: UspsEnvelope;
  try {
    envelope = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { subscriptionId, subscriptionType, timestamp, payload } = envelope;

  // Verify the signature over `timestamp + payload`. A subscription created
  // without a `secret` gets no X-HMAC header at all, so there is nothing to
  // verify - that is an explicit, documented branch (see
  // references/verification.md), not an accidental bypass.
  if (!secret) {
    warnNoSecretOnce();
  } else if (!verifyUspsSignature(timestamp, payload, hmacHeader, secret)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  // Only now is it safe to parse the inner payload
  let tracking: Record<string, unknown>;
  try {
    tracking = JSON.parse(payload);
  } catch {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  console.log(`Received ${subscriptionType} notification (${subscriptionId})`);

  // Dispatch on subscription type. Both documented tracking shapes (standard and
  // Detailed Scan) carry `TRACKING`; keep the default branch for other topics
  // - see references/overview.md.
  switch (subscriptionType) {
    case 'TRACKING':
      handleTrackingEvent(tracking);
      break;
    default:
      console.log(`Unhandled subscriptionType: ${subscriptionType}`);
  }

  // Acknowledge quickly with exactly 200: USPS retries anything else for 24 hours,
  // then suspends the listener URL. Do heavy work async.
  return NextResponse.json({ received: true });
}

interface UspsScan {
  eventCode?: string;
  eventType?: string;
  GMTTimestamp?: string;
}

/**
 * Handle a TRACKING notification payload.
 *
 * `status` is free text (e.g. "Delivered, Front Door/Porch"), so route on each
 * scan's `eventCode` (USPS Publication 199, Appendix G) instead of exact status
 * strings. There is no delivery ID: store scans keyed on tracking number,
 * `eventCode` and `GMTTimestamp` so a retried notification is a no-op.
 */
function handleTrackingEvent(tracking: Record<string, unknown>) {
  console.log(`Tracking ${tracking.trackingNumber}: ${tracking.status}`);

  const scans = (tracking.trackingEvents as UspsScan[] | undefined) ?? [];
  for (const scan of scans) {
    console.log(`  scan ${scan.eventCode} (${scan.eventType}) at ${scan.GMTTimestamp}`);
    // Your code: upsert the scan by trackingNumber + eventCode + GMTTimestamp,
    // and update the item's status only if GMTTimestamp is newer than what you have
  }
}
