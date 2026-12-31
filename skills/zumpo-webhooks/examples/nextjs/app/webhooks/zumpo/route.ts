// Generated with: zumpo-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { constructWebhookEvent, ZumpoSignatureError } from '@zumpo/sdk';
import { handleZumpoEvent, processedEvents, type ZumpoEvent } from '@/lib/zumpo';

// The SDK uses node:crypto
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const secret = process.env.ZUMPO_WEBHOOK_SECRET;
  if (!secret) {
    console.error('ZUMPO_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Raw body is required: the signature covers the exact bytes Zumpo sent
  const rawBody = await request.text();

  let event: ZumpoEvent;
  try {
    // Checks x-zumpo-signature = hex HMAC-SHA256(secret, `${x-zumpo-timestamp}.${rawBody}`),
    // enforces a 5-minute window in both directions, then parses the JSON.
    event = constructWebhookEvent({
      rawBody,
      headers: Object.fromEntries(request.headers),
      secret,
    }) as ZumpoEvent;
  } catch (err) {
    if (err instanceof ZumpoSignatureError) {
      // 400, like Zumpo's own sample: a retry would fail the same way, and any
      // 4xx other than 408/429 is final, so Zumpo will not keep retrying.
      console.error(`Zumpo webhook rejected: ${err.message}`);
      return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
    }
    throw err;
  }

  // Retries and redeliveries reuse the event id (body `id` === x-zumpo-event-id).
  // Dedupe on the id, never on contents: two different events can carry identical data.
  if (processedEvents.has(event.id)) {
    return NextResponse.json({ received: true, duplicate: true });
  }
  processedEvents.add(event.id);

  console.log(`Received ${event.type} (id: ${event.id})`);
  handleZumpoEvent(event);

  // Acknowledge quickly; do slow work in a queue. Holding the connection open
  // is the usual cause of spurious retries.
  return NextResponse.json({ received: true });
}
