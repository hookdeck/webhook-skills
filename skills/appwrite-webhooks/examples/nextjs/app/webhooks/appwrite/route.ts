// Generated with: appwrite-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyAppwriteWebhook, toleranceFromEnv, parseEvents, handleEvent, isObject } from '../../../lib/appwrite';

export async function POST(request: NextRequest) {
  const secret = process.env.APPWRITE_WEBHOOK_SECRET;
  if (!secret) {
    console.error('APPWRITE_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());

  const deliveryId = request.headers.get('x-appwrite-webhook-delivery-id');
  const result = verifyAppwriteWebhook({
    rawBody,
    deliveryId,
    timestamp: request.headers.get('x-appwrite-webhook-timestamp'),
    signature: request.headers.get('x-appwrite-webhook-signature-256'),
    secret,
    toleranceSeconds: toleranceFromEnv(),
  });
  if (!result.valid) {
    console.error(`Appwrite webhook verification failed: ${result.error}`);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!isObject(body)) {
    return NextResponse.json({ error: 'Body must be a JSON object' }, { status: 400 });
  }

  // The delivery id is signed and stays the same on every retry: use it as the idempotency key
  console.log(`Appwrite delivery ${deliveryId}`);
  handleEvent(parseEvents(request.headers.get('x-appwrite-webhook-events')), body);

  // Appwrite waits up to 15 seconds: respond quickly and do slow work asynchronously
  return NextResponse.json({ received: true });
}
