// Generated with: checkbook-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyCheckbookSignature, handleEvent, isObject } from '../../../lib/checkbook';

export async function POST(request: NextRequest) {
  const webhookKey = process.env.CHECKBOOK_WEBHOOK_KEY;
  if (!webhookKey) {
    console.error('CHECKBOOK_WEBHOOK_KEY is not set');
    return NextResponse.json({ error: 'Webhook key not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers the raw body plus the nonce
  const rawBody = Buffer.from(await request.arrayBuffer());

  const result = verifyCheckbookSignature(rawBody, request.headers.get('signature'), webhookKey);
  if (!result.valid) {
    console.error(`Checkbook webhook signature verification failed: ${result.error}`);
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

  // No event id is sent: dedupe on type + id + status (+ event_ts when present)
  handleEvent(body);

  // Respond 2xx within 10 seconds; do slow work asynchronously
  return NextResponse.json({ received: true });
}
