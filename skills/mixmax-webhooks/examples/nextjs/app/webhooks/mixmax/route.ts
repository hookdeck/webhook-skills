// Generated with: mixmax-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyMixmaxSignature, isTimestampFresh } from '../../../lib/mixmax';

export async function POST(request: NextRequest) {
  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const webhookId = request.headers.get('x-mixmax-webhook-id');
  const timestamp = request.headers.get('x-mixmax-timestamp');
  const signature = request.headers.get('x-mixmax-signature');

  // Verify the signature before trusting the payload
  if (!verifyMixmaxSignature(rawBody, webhookId, timestamp, signature, process.env.MIXMAX_WEBHOOK_SECRET)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (!isTimestampFresh(timestamp ?? '', Number(process.env.MIXMAX_WEBHOOK_TOLERANCE_SECONDS))) {
    console.error('Webhook timestamp outside tolerance');
    return NextResponse.json({ error: 'Timestamp outside tolerance' }, { status: 401 });
  }

  // Parse only after verification
  let event: Record<string, any>;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  // "Send test event" deliveries carry "test": true and placeholder ids
  if (event.test === true) {
    console.log(`Test event received: ${event.eventName}`);
    return NextResponse.json({ received: true });
  }

  const eventName = event.eventName;

  // Delivery is at least once and in no particular order: make handlers idempotent.
  // call:recording-available carries eventId; call:started/completed dedupe on callId + eventName.
  switch (eventName) {
    case 'call:recording-available':
      // Download the audio from recordingUrl with an API token (X-API-Token)
      console.log(`Recording ready for call ${event.callId} (event ${event.eventId}): ${event.recordingUrl}`);
      break;

    case 'call:started':
      console.log(`Call ${event.callId} started by user ${event.userId} to ${event.phoneNumber}`);
      break;

    case 'call:completed':
      console.log(`Call ${event.callId} completed at ${event.completedAt}`);
      break;

    case 'message:received':
      console.log(`Email received: ${event.subject} (thread ${event.threadId})`);
      break;

    case 'opened':
      console.log(`Message ${event.messageId} opened by ${event.recipientEmail}`);
      break;

    case undefined:
      // Actions with transforms or a custom payload send their own body without eventName
      console.log('Received a custom webhook payload');
      break;

    default:
      console.log(`Unhandled event: ${eventName}`);
  }

  return NextResponse.json({ received: true });
}
