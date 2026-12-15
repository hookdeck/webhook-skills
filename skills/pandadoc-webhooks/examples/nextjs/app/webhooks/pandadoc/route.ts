// Generated with: pandadoc-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyPandaDocSignature, handleEvent, isObject } from '../../../lib/pandadoc';

export async function POST(request: NextRequest) {
  const sharedKey = process.env.PANDADOC_WEBHOOK_KEY;
  if (!sharedKey) {
    console.error('PANDADOC_WEBHOOK_KEY is not set');
    return NextResponse.json({ error: 'Webhook key not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers the raw body only
  const rawBody = Buffer.from(await request.arrayBuffer());

  // The signature is in the query string (?signature=...), not a header
  const signatures = request.nextUrl.searchParams.getAll('signature');
  if (!verifyPandaDocSignature(rawBody, signatures, sharedKey)) {
    console.error('PandaDoc webhook signature verification failed');
    // Never answer 410: PandaDoc deactivates the subscription on a 410
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let events: unknown;
  try {
    events = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  // The body is a JSON array: one delivery can carry several events
  if (!Array.isArray(events)) {
    return NextResponse.json({ error: 'Body must be a JSON array' }, { status: 400 });
  }

  // Dedupe on X-PandaDoc-Webhook-Event-Id (the same on a manual resend from Webhooks History)
  const deliveryId = request.headers.get('x-pandadoc-webhook-event-id');
  console.log(`PandaDoc delivery ${deliveryId || '(no id)'}: ${events.length} event(s)`);
  for (const item of events) {
    if (isObject(item)) handleEvent(item);
  }

  // Respond within 20 seconds; any status below 400 counts as delivered
  return NextResponse.json({ received: true });
}
