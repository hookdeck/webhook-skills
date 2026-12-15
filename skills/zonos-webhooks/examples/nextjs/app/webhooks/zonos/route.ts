// Generated with: zonos-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyZonosSignature, webhookType, handleEvent, isObject } from '../../../lib/zonos';

export async function POST(request: NextRequest) {
  const secret = process.env.ZONOS_WEBHOOK_SECRET;
  if (!secret) {
    console.error('ZONOS_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers the raw body only
  const rawBody = Buffer.from(await request.arrayBuffer());

  const result = verifyZonosSignature(rawBody, request.headers.get('zonos-signature'), secret);
  if (!result.valid) {
    console.error(`Zonos webhook signature verification failed: ${result.error}`);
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

  handleEvent(webhookType(body, request.nextUrl.searchParams.get('type')), body);

  // Answer quickly with a 2xx and do slow work asynchronously
  return NextResponse.json({ received: true });
}
