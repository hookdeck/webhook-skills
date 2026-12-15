// Generated with: anchor-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyAnchorSignature, handleEvent, isObject } from '../../../lib/anchor';

export async function POST(request: NextRequest) {
  const token = process.env.ANCHOR_WEBHOOK_SECRET;
  if (!token) {
    console.error('ANCHOR_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers the raw body only
  const rawBody = Buffer.from(await request.arrayBuffer());

  if (!verifyAnchorSignature(rawBody, request.headers.get('x-anchor-signature'), token)) {
    console.error('Anchor webhook signature verification failed');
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

  // JSON:API: the event is body.data (id, type, attributes, relationships); body.included holds
  // the related resources when the webhook has Support Included on
  const data = isObject(body.data) ? body.data : {};
  // AtLeastOnce webhooks are retried: dedupe on the event id
  console.log(`Anchor event ${typeof data.id === 'string' ? data.id : '(no id)'}`);
  handleEvent(data);

  // Anchor treats 200 as success: answer 200 (not 202/204), quickly
  return NextResponse.json({ received: true }, { status: 200 });
}
