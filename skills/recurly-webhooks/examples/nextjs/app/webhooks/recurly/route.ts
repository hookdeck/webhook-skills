// Generated with: recurly-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyRecurlySignature, verifyBasicAuth } from './verify';

// Ensure this route runs on the Node.js runtime (uses node:crypto).
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  // Read the RAW body — the signature is computed over the exact bytes Recurly
  // sent, so never parse before verifying.
  const rawBody = await request.text();

  // 1. Optional HTTP Basic Auth (defense in depth; the only check XML endpoints have)
  if (
    !verifyBasicAuth(
      request.headers.get('authorization'),
      process.env.RECURLY_WEBHOOK_USER,
      process.env.RECURLY_WEBHOOK_PASSWORD
    )
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // 2. Verify the signature over the raw body
  const signature = request.headers.get('recurly-signature');
  if (!signature) {
    return NextResponse.json({ error: 'Missing recurly-signature header' }, { status: 400 });
  }
  if (!verifyRecurlySignature(rawBody, signature, process.env.RECURLY_WEBHOOK_SECRET)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  // 3. Parse AFTER verification. A JSON notification is a small object that
  //    names the event with `object_type` and `event_type`, plus the object's
  //    identifier (`uuid` for subscriptions and payments).
  let notification: Record<string, any>;
  try {
    notification = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // The same across retries: use it to skip notifications you've already handled.
  const notificationId = request.headers.get('recurly-notification-id');
  const eventKey = `${notification.object_type}.${notification.event_type}`;

  // 4. Dispatch on object_type + event_type
  switch (eventKey) {
    case 'subscription.created':
      console.log('New subscription:', notification.uuid, notificationId);
      // Your code: provision access, send a welcome email, etc.
      break;

    case 'subscription.updated':
      console.log('Subscription updated:', notification.uuid);
      // Your code: adjust entitlements for the new plan or quantity.
      break;

    case 'subscription.canceled':
      console.log('Subscription canceled:', notification.uuid);
      // Your code: schedule access removal at term end.
      break;

    case 'subscription.expired':
      console.log('Subscription expired:', notification.uuid);
      // Your code: revoke access.
      break;

    case 'subscription.renewed':
      console.log('Subscription renewed:', notification.uuid);
      // Your code: extend access for the new term.
      break;

    case 'payment.succeeded':
      console.log('Payment succeeded:', notification.uuid);
      // Your code: record the payment, send a receipt.
      break;

    case 'payment.failed':
      console.log('Payment failed:', notification.uuid);
      // Your code: notify the customer.
      break;

    default:
      console.log(`Unhandled notification: ${eventKey}`);
  }

  // Optional: confirm state with the Recurly API before acting on it. Webhooks
  // can arrive out of order, so fetch the object to read its current state:
  //
  //   import { Client } from 'recurly';
  //   const client = new Client(process.env.RECURLY_API_KEY!);
  //   const sub = await client.getSubscription('uuid-' + notification.uuid);

  // Acknowledge receipt quickly; do heavy work asynchronously.
  return NextResponse.json({ received: true });
}
