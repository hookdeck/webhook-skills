// Generated with: svix-webhooks skill
// https://github.com/hookdeck/webhook-skills

import { NextResponse } from 'next/server';
import { Webhook } from 'svix';

export const dynamic = 'force-dynamic';

// Svix defines no event types and doesn't add one to the body: the sender does.
// Most senders use a top-level `type`, `event_type` or `eventType` key.
type SvixEvent = {
  type?: string;
  event_type?: string;
  eventType?: string;
  [key: string]: unknown;
};

// Map each event type your sender documents to a handler, for example
// handlers['<event type from your sender>'] = (event) => { ... };
const handlers: Record<string, (event: SvixEvent) => void> = {};

export async function POST(request: Request) {
  const secret = process.env.SVIX_WEBHOOK_SECRET;
  if (!secret || !secret.startsWith('whsec_')) {
    console.error('Invalid webhook secret configuration');
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 });
  }

  // Svix sends svix-* headers; Standard Webhooks senders may use webhook-*.
  const svixId = request.headers.get('svix-id') ?? request.headers.get('webhook-id');
  const svixTimestamp =
    request.headers.get('svix-timestamp') ?? request.headers.get('webhook-timestamp');
  const svixSignature =
    request.headers.get('svix-signature') ?? request.headers.get('webhook-signature');
  if (!svixId || !svixTimestamp || !svixSignature) {
    return NextResponse.json({ error: 'Missing required webhook headers' }, { status: 400 });
  }

  // Read the RAW body — do not JSON.parse before verifying.
  const rawBody = await request.text();

  try {
    const wh = new Webhook(secret);
    // As of svix 2.x verify() returns undefined, so the payload is parsed below.
    wh.verify(rawBody, {
      'svix-id': svixId,
      'svix-timestamp': svixTimestamp,
      'svix-signature': svixSignature,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const detail = /timestamp/i.test(msg) ? 'Timestamp too old' : 'Invalid signature';
    console.error('Webhook verification failed:', err);
    return NextResponse.json({ error: detail }, { status: 400 });
  }

  // Verified — only now is it safe to parse.
  let event: SvixEvent;
  try {
    event = JSON.parse(rawBody) as SvixEvent;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // Check your sender's docs and keep the key it uses.
  const eventType = event?.type ?? event?.event_type ?? event?.eventType;
  console.log(`Received Svix webhook: ${eventType}`);

  const handle =
    eventType && Object.hasOwn(handlers, eventType) ? handlers[eventType] : undefined;
  if (handle) {
    handle(event);
  } else {
    console.log('Unhandled event type:', eventType);
  }

  return NextResponse.json({ success: true, type: eventType ?? null }, { status: 200 });
}
