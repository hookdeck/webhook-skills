// Generated with: chatwoot-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// X-Chatwoot-Signature is "sha256=" followed by a 64-character lowercase hex digest
const SIG_RE = /^sha256=[0-9a-f]{64}$/;

/**
 * Verify a Chatwoot webhook signature.
 *
 * X-Chatwoot-Signature = "sha256=" + hex(HMAC-SHA256(secret, "<X-Chatwoot-Timestamp>.<raw body>"))
 */
export function verifyChatwootSignature(
  rawBody: Buffer,
  signature: string | null,
  timestamp: string | null,
  secret: string | undefined
): boolean {
  if (!signature || !timestamp || !secret || !SIG_RE.test(signature)) {
    return false;
  }

  // Build the signed message as bytes: timestamp header as received, '.', raw body
  const expected = 'sha256=' + crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest('hex');

  const received = Buffer.from(signature, 'latin1');
  const computed = Buffer.from(expected, 'latin1');
  if (received.length !== computed.length) {
    return false;
  }
  return crypto.timingSafeEqual(received, computed);
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * The timestamp is Unix SECONDS.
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
  const signature = request.headers.get('x-chatwoot-signature');
  const timestamp = request.headers.get('x-chatwoot-timestamp');
  const deliveryId = request.headers.get('x-chatwoot-delivery');

  // Verify the signature before trusting the payload
  if (!verifyChatwootSignature(rawBody, signature, timestamp, process.env.CHATWOOT_WEBHOOK_SECRET)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (!isTimestampFresh(timestamp as string, Number(process.env.CHATWOOT_WEBHOOK_TOLERANCE_SECONDS))) {
    console.error('Webhook timestamp outside tolerance');
    return NextResponse.json({ error: 'Timestamp outside tolerance' }, { status: 401 });
  }

  // Parse only after verification
  let payload: any;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  // X-Chatwoot-Delivery (when present) is a unique delivery ID: use it for deduplication
  console.log(`Received ${payload.event} (delivery ${deliveryId || 'n/a'})`);

  // Dispatch on the body's `event` field
  switch (payload.event) {
    case 'message_created': {
      // Message payload: id, content, message_type (incoming/outgoing/...), private, conversation, sender
      const conversationId = payload.conversation?.display_id ?? payload.conversation?.id;
      console.log(`Message ${payload.id} (${payload.message_type}) in conversation ${conversationId}`);
      break;
    }

    case 'conversation_created':
      // Conversation payload: id is the conversation number shown in the dashboard
      console.log(`Conversation ${payload.id} created in inbox ${payload.inbox_id}`);
      break;

    case 'conversation_status_changed':
      // status is open, resolved, pending or snoozed
      console.log(`Conversation ${payload.id} is now ${payload.status}`);
      break;

    default:
      // conversation_updated, message_updated, contact_created, webwidget_triggered, ...
      console.log(`Unhandled event type: ${payload.event}`);
  }

  return NextResponse.json({ received: true });
}
