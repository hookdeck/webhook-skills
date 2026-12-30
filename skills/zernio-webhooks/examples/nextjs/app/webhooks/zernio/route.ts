// Generated with: zernio-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { dedupeKey, readEvent, type ZernioEvent } from '@/lib/event';
import { hasSignature, isTimestampFresh, verifyZernioWebhook } from '@/lib/verify';

// Events already handled. Use a database or cache with a unique index in production.
const processedEvents = new Set<string>();

export async function POST(request: NextRequest) {
  // Raw body is required for signature verification
  const body = await request.text();

  if (!hasSignature(request.headers)) {
    return NextResponse.json({ error: 'No signature provided' }, { status: 401 });
  }

  if (!verifyZernioWebhook(body, request.headers, process.env.ZERNIO_WEBHOOK_SECRET)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  if (!isTimestampFresh(request.headers)) {
    return NextResponse.json({ error: 'Timestamp outside the tolerance' }, { status: 400 });
  }

  // Parse the payload after verification
  let event: ZernioEvent;
  try {
    event = readEvent(JSON.parse(body));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // Zernio delivers at least once, and the event id is stable across retries
  const key = dedupeKey(event.id);
  if (processedEvents.has(key)) {
    return NextResponse.json({ received: true, duplicate: true });
  }
  processedEvents.add(key);

  console.log(`Received ${event.type} event (id: ${event.id})`);

  if (event.truncated) {
    console.log(`${event.type} arrived shortened: fetch ${event.objectId} from the API`);
    // TODO: Fetch the full resource before you use fields other than ids
  }

  switch (event.type) {
    case 'webhook.test':
      console.log('Test event received');
      break;

    case 'post.scheduled':
      console.log(`Post ${event.objectId} scheduled for ${event.scheduledFor}`);
      break;

    case 'post.published':
      console.log(`Post ${event.objectId} published`);
      // TODO: Store targets[].url, notify the author, etc.
      break;

    case 'post.partial':
      console.log(`Post ${event.objectId} published on some platforms only`);
      // TODO: Retry the failed targets
      break;

    case 'post.failed':
      console.log(`Post ${event.objectId} failed on every platform`);
      // TODO: Alert the author, inspect targets[].errorCategory
      break;

    case 'post.platform.published':
      console.log(`Post ${event.objectId} published on ${event.targets[0]?.platform}`);
      break;

    case 'post.platform.failed':
      console.log(`Post ${event.objectId} failed on ${event.targets[0]?.platform}: ${event.targets[0]?.error}`);
      break;

    case 'message.received':
      console.log(`Message on ${event.platform}: ${event.text}`);
      // TODO: Route to support, reply via the inbox API
      break;

    case 'comment.received':
      console.log(`Comment received on account ${event.accountId}: ${event.text}`);
      break;

    case 'account.connected':
      console.log(`Account connected: ${event.platform} @${event.username}`);
      break;

    case 'account.disconnected':
      console.log(`Account disconnected (${event.reason?.type}): ${event.reason?.message}`);
      // TODO: Prompt the user to reconnect
      break;

    default:
      console.log(`Unhandled event: ${event.type}`);
  }

  // Return 2xx within 5 seconds; do heavy work in the background
  return NextResponse.json({ received: true });
}
