// Generated with: synctera-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

const WEBHOOK_SECRET = process.env.SYNCTERA_WEBHOOK_SECRET || '';
const TOLERANCE_SECONDS = 5 * 60; // reject timestamps >5 minutes from now

/**
 * Verify a Synctera webhook.
 *
 * Synctera signs `${Request-Timestamp}.${rawBody}` with HMAC-SHA256 and
 * hex-encodes it. Headers: `Synctera-Signature` (hex, two "."-delimited
 * signatures during a rolling secret) and `Request-Timestamp` (POSIX seconds).
 * The secret comes from POST /v0/webhook_secrets — NOT your API key.
 */
function verifySyncteraSignature(
  rawBody: string,
  signatureHeader: string | null,
  timestamp: string | null,
  secret: string
): boolean {
  if (!signatureHeader || !timestamp || !/^\d+$/.test(timestamp)) return false;

  // Replay protection: Request-Timestamp within 5 minutes of now
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > TOLERANCE_SECONDS) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`) // "." is a literal separator
    .digest('hex');

  // During a rolling secret, the header holds two "."-delimited signatures
  return signatureHeader.split('.').some((candidate) => {
    try {
      return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(expected));
    } catch {
      return false;
    }
  });
}

export async function POST(request: NextRequest) {
  // Read the RAW body — do not parse before verifying
  const rawBody = await request.text();
  const signature = request.headers.get('synctera-signature');
  const timestamp = request.headers.get('request-timestamp');

  if (!signature || !timestamp) {
    return NextResponse.json({ error: 'Missing signature headers' }, { status: 400 });
  }

  if (!verifySyncteraSignature(rawBody, signature, timestamp, WEBHOOK_SECRET)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  const event = JSON.parse(rawBody);

  // event_resource is the changed resource as an escaped JSON string (absent on
  // events fired with POST /v0/webhooks/trigger), so parse it a second time.
  const resource = event.event_resource ? JSON.parse(event.event_resource) : null;

  // Event types are <resource>.[<sub-resource>.]<action>; the full list is in
  // Synctera's API reference (the event_type_explicit enum).
  switch (event.type) {
    case 'ACCOUNT.UPDATED':
      console.log('Account updated:', resource?.id, 'event', event.id);
      // Your code: sync account status
      break;

    case 'TRANSACTION.POSTED.CREATED':
      console.log('Transaction posted:', resource?.id, 'event', event.id);
      // Your code: reconcile your ledger
      break;

    default:
      console.log(`Unhandled event type: ${event.type}`);
  }

  // Acknowledge within 5 seconds or Synctera retries
  return NextResponse.json({ received: true });
}
