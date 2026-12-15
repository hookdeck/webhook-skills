// Generated with: synthesia-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifySynthesiaSignature, isTimestampFresh } from '../../../lib/synthesia';

export async function POST(request: NextRequest) {
  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get('synthesia-signature');
  const timestamp = request.headers.get('synthesia-timestamp');

  // Verify the signature before trusting the payload
  if (!verifySynthesiaSignature(rawBody, signature, timestamp, process.env.SYNTHESIA_WEBHOOK_SECRET)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (!isTimestampFresh(timestamp as string, Number(process.env.SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS))) {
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
  if (event === null || typeof event !== 'object') {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const type = event.type;
  const data = event.data && typeof event.data === 'object' ? event.data : {};
  console.log(`Received ${type} for video ${data.id}`);

  // Synthesia expects a response within six seconds: queue slow work
  switch (type) {
    case 'video.completed':
      // data.download, data.captions and data.thumbnail are time-limited URLs.
      // data.callbackId is the metadata you set when creating the video.
      console.log(`Video ${data.id} completed (callbackId ${data.callbackId}, duration ${data.duration})`);
      break;

    case 'video.failed':
      console.log(`Video ${data.id} failed: ${data.message}`);
      break;

    default:
      console.log(`Unhandled event type: ${type}`);
  }

  return NextResponse.json({ received: true });
}
