// Generated with: talkable-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyTalkableSignature, toleranceFromEnv, handleEvent, isObject } from '../../../lib/talkable';

export async function POST(request: NextRequest) {
  const key = process.env.TALKABLE_WEBHOOK_KEY;
  if (!key) {
    console.error('TALKABLE_WEBHOOK_KEY is not set');
    return NextResponse.json({ error: 'Webhook key not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers the raw body only
  const rawBody = Buffer.from(await request.arrayBuffer());

  const result = verifyTalkableSignature(
    rawBody,
    request.headers.get('x-talkable-signature'),
    request.headers.get('x-talkable-timestamp'),
    key,
    { requireTimestamp: process.env.TALKABLE_REQUIRE_TIMESTAMP === 'true', toleranceSeconds: toleranceFromEnv() }
  );
  if (!result.valid) {
    console.error(`Talkable webhook verification failed: ${result.error}`);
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

  // Failed deliveries can be retried: dedupe on an id you add as a payload attribute
  // (e.g. event_id = {{ origin.id }})
  handleEvent(body);

  return NextResponse.json({ received: true });
}
