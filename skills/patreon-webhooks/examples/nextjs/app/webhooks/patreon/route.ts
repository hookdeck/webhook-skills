// Generated with: patreon-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyPatreonSignature } from '../../../lib/verify-patreon-signature';

export async function POST(request: NextRequest) {
  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get('x-patreon-signature');
  const eventType = request.headers.get('x-patreon-event');

  // Verify the signature before trusting the payload (or the event header)
  if (!verifyPatreonSignature(rawBody, signature, process.env.PATREON_WEBHOOK_SECRET)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  // Parse only after verification
  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  // JSON:API document: the changed resource is in `data`, related ones in `included`
  const resource = payload.data || {};
  const attributes = resource.attributes || {};
  console.log(`Received ${eventType} for ${resource.type} ${resource.id}`);

  // The event name is only in the X-Patreon-Event header
  switch (eventType) {
    case 'members:pledge:create':
      // New paid pledge: grant access for the entitled tiers
      console.log(`New pledge: ${attributes.currently_entitled_amount_cents} cents, status ${attributes.patron_status}`);
      break;

    case 'members:pledge:update':
      // Upgrade or downgrade: re-check relationships.currently_entitled_tiers
      console.log(`Pledge changed: now ${attributes.currently_entitled_amount_cents} cents`);
      break;

    case 'members:pledge:delete':
      // Pledge deleted: schedule access removal
      console.log(`Pledge deleted for member ${resource.id}`);
      break;

    case 'members:update':
      // Includes charge events: sync patron_status and last_charge_status
      console.log(`Member updated: ${attributes.patron_status}, last charge ${attributes.last_charge_status}`);
      break;

    case 'posts:publish':
      console.log(`Post published: ${attributes.title} ${attributes.url}`);
      break;

    default:
      // members:create, members:delete, posts:update, posts:delete and anything new
      console.log(`Unhandled event type: ${eventType}`);
  }

  return NextResponse.json({ received: true });
}
