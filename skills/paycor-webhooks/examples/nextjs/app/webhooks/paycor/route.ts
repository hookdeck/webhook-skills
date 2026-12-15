// Generated with: paycor-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyPaycorSignature, handleEvent, isObject } from '../../../lib/paycor';

export async function POST(request: NextRequest) {
  const secret = process.env.PAYCOR_EVENT_SECRET;
  // The URL comes from configuration, NOT from request.url or Host / X-Forwarded-* headers: proxies and
  // tunnels rewrite those, and the signed URL is the Event Notification URL set in AppCreator, byte for byte
  const notificationUrl = process.env.PAYCOR_NOTIFICATION_URL;
  if (!secret || !notificationUrl) {
    console.error('PAYCOR_EVENT_SECRET and PAYCOR_NOTIFICATION_URL must be set');
    return NextResponse.json({ error: 'Webhook verification not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());

  const result = verifyPaycorSignature({
    rawBody,
    signature: request.headers.get('paycor-signature'),
    date: request.headers.get('date'),
    notificationUrl,
    secret,
  });
  if (!result.valid) {
    console.error(`Paycor notification verification failed: ${result.error}`);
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

  // EventId identifies the event: use it as the idempotency key
  console.log(`Paycor event ${typeof body.EventId === 'string' ? body.EventId : 'unknown'}`);
  handleEvent(body);

  return NextResponse.json({ received: true });
}
