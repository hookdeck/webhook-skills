// Generated with: dojo-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyDojoSignature, handleEvent, isObject, text } from '../../../lib/dojo';

export async function POST(request: NextRequest) {
  const secret = process.env.DOJO_WEBHOOK_SECRET;
  if (!secret) {
    console.error('DOJO_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers the raw body only
  const rawBody = Buffer.from(await request.arrayBuffer());

  // Dojo sends "Dojo-Signature"; header lookup is case-insensitive
  if (!verifyDojoSignature(rawBody, request.headers.get('dojo-signature'), secret)) {
    console.error('Dojo webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let event: unknown;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!isObject(event)) {
    return NextResponse.json({ error: 'Body must be a JSON object' }, { status: 400 });
  }

  // Dojo retries non-2xx responses up to 12 times: dedupe on the event id
  console.log(`Dojo event ${text(event.id)}`);
  handleEvent(event);

  return NextResponse.json({ received: true });
}
