// Generated with: ghost-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyGhostSignature, eventName, handleEvent, isObject } from '../../../lib/ghost';

export async function POST(request: NextRequest) {
  const secret = process.env.GHOST_WEBHOOK_SECRET;
  if (!secret) {
    console.error('GHOST_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers the raw body (plus timestamp)
  const rawBody = Buffer.from(await request.arrayBuffer());

  const result = verifyGhostSignature(rawBody, request.headers.get('x-ghost-signature'), secret);
  if (!result.valid) {
    // Also what you get when the webhook has no secret: Ghost then sends no header
    console.error(`Ghost webhook signature verification failed: ${result.error}`);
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

  handleEvent(eventName(body, request.nextUrl.searchParams.get('event')), body);

  // Ghost gives up after a 2-second request timeout: answer fast, do slow work async
  return NextResponse.json({ received: true });
}
