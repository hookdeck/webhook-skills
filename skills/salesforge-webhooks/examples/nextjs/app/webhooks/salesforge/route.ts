// Generated with: salesforge-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { isTimestampFresh, verifySalesforgeSignature } from '../../../lib/salesforge';

export async function POST(request: NextRequest) {
  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signatureHeader = request.headers.get('x-salesforgeai-webhook-signature');
  const eventId = request.headers.get('x-salesforgeai-webhook-event-id');

  // Verify the signature before trusting the payload
  const result = verifySalesforgeSignature(
    rawBody,
    signatureHeader,
    eventId,
    process.env.SALESFORGE_WEBHOOK_SECRET
  );
  if (!result.valid) {
    console.error(`Webhook signature verification failed: ${result.error}`);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (!isTimestampFresh(result.timestamp ?? '', Number(process.env.SALESFORGE_WEBHOOK_TOLERANCE_SECONDS))) {
    console.error('Webhook timestamp outside tolerance');
    return NextResponse.json({ error: 'Timestamp outside tolerance' }, { status: 401 });
  }

  // Parse only after verification
  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  // Each webhook subscribes to one event type; the body names it in webhookInfo.type.
  // The event ID header is the deduplication key.
  const type = event.webhookInfo?.type;
  console.log(`Received Salesforge ${type} (event ${eventId})`);

  switch (type) {
    case 'email_sent':
      // A sequence email was sent to a contact
      console.log('Email sent');
      break;

    case 'email_replied':
    case 'lead_replied':
      // A contact replied (lead_replied supersedes email_replied on multichannel sequences)
      console.log('Lead replied');
      break;

    case 'email_bounced':
      // The email bounced: stop contacting this address
      console.log('Email bounced');
      break;

    case 'contact_unsubscribed':
      // The contact unsubscribed: suppress them in your systems too
      console.log('Contact unsubscribed');
      break;

    default:
      // email_opened, link_clicked, label_changed, meeting_booked, linkedin_* and anything new
      console.log(`Unhandled event type: ${type}`);
  }

  return NextResponse.json({ received: true });
}
