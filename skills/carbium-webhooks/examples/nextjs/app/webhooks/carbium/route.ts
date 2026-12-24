import { after, NextRequest, NextResponse } from 'next/server';
import { verifyWebhook, type WebhookEvent } from '@carbium/sdk/webhooks';

// What to answer when verifyWebhook refuses a delivery. Any other reason is a signature that does not hold: 401.
const REFUSALS: Record<string, [number, string]> = {
  missing_header: [400, 'Missing webhook-id, webhook-timestamp or webhook-signature header'],
  bad_secret: [500, 'CARBIUM_WEBHOOK_SECRET is not a whsec_ secret'],
  bad_json: [400, 'Invalid JSON'],
};

// Optional replay window in seconds. Off by default: Hookdeck retries and replays keep the original
// timestamp, so a window would reject late redeliveries. Set CARBIUM_WEBHOOK_TOLERANCE_SECONDS to a
// positive whole number (Carbium advises 300) to opt in; anything else leaves the check off.
function toleranceSeconds(): number {
  const raw = (process.env.CARBIUM_WEBHOOK_TOLERANCE_SECONDS ?? '').trim();
  return /^\d+$/.test(raw) && Number(raw) > 0 ? Number(raw) : Infinity;
}

export async function POST(request: NextRequest) {
  const secret = process.env.CARBIUM_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'CARBIUM_WEBHOOK_SECRET not configured' }, { status: 500 });
  }

  // The RAW bytes: do not parse before verifying
  const rawBody = await request.arrayBuffer();
  let events: WebhookEvent[];
  try {
    events = await verifyWebhook(rawBody, request.headers, secret, { toleranceSeconds: toleranceSeconds() });
  } catch (err) {
    const [status, error] = REFUSALS[(err as { reason?: string }).reason ?? ''] ?? [401, 'Invalid signature'];
    return NextResponse.json({ error }, { status });
  }

  // Dedupe on webhook-id: it is the same on every try, and delivery is at least once
  const id = request.headers.get('webhook-id') as string;
  // Runs once the answer is sent: Carbium waits 15 seconds, then sends the same event again
  after(() => {
    for (const event of events) handle(id, event);
  });
  return NextResponse.json({ received: true });
}

// There is no event type field: the shape of the item tells what arrived
function handle(id: string, event: WebhookEvent) {
  if (event.test) {
    console.log(`Test delivery ${id}`);
  } else if (event.truncated) {
    // The full body was over 65,536 bytes: fetch the rest with getTransaction(event.signature)
    console.log(`Large transaction ${event.signature} in slot ${event.slot}: ${event.err ? 'failed' : 'succeeded'} (${id})`);
  } else {
    const signature = (event.transaction as { signatures?: string[] } | undefined)?.signatures?.[0];
    const failed = (event.meta as { err?: unknown } | undefined)?.err;
    console.log(`Transaction ${signature} in slot ${event.slot}: ${failed ? 'failed' : 'succeeded'} (${id})`);
  }
}
