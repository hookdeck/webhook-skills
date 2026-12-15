// Generated with: docuseal-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyDocusealSignature, toleranceFromEnv, handleEvent, isObject, idOf } from '../../../lib/docuseal';

export async function POST(request: NextRequest) {
  const secret = process.env.DOCUSEAL_WEBHOOK_SECRET;
  if (!secret) {
    console.error('DOCUSEAL_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers "<timestamp>.<raw body>"
  const rawBody = Buffer.from(await request.arrayBuffer());

  const result = verifyDocusealSignature(rawBody, request.headers.get('x-docuseal-signature'), secret, {
    toleranceSeconds: toleranceFromEnv(),
  });
  if (!result.valid) {
    console.error(`DocuSeal webhook signature verification failed: ${result.error}`);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!isObject(body) || typeof body.event_type !== 'string' || !isObject(body.data)) {
    return NextResponse.json({ error: 'Expected { event_type, timestamp, data }' }, { status: 400 });
  }

  // Retries reuse the event's timestamp: event_type + data.id + timestamp makes a dedupe key
  const timestamp = typeof body.timestamp === 'string' ? body.timestamp : '';
  console.log(`DocuSeal event ${body.event_type}:${idOf(body.data.id)}:${timestamp}`);
  handleEvent(body.event_type, body.data);

  // Respond 2xx quickly; failed deliveries (4xx/5xx) are retried
  return NextResponse.json({ received: true });
}
