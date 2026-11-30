// Generated with: polar-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
// @polar-sh/sdk 1.x: import from the API version your endpoint uses (2026-10 here).
import { webhooks } from '@polar-sh/sdk/2026-10';

export async function POST(request: NextRequest) {
  // Read the RAW body — signature verification must run on the exact bytes.
  const body = await request.text();

  // Standard Webhooks headers. validateEvent expects a plain Record<string, string>.
  const headers = {
    'webhook-id': request.headers.get('webhook-id') ?? '',
    'webhook-timestamp': request.headers.get('webhook-timestamp') ?? '',
    'webhook-signature': request.headers.get('webhook-signature') ?? '',
  };

  let event;
  try {
    // validateEvent verifies the signature AND parses the payload in one call.
    // Pass the endpoint's whsec_ secret as-is. SDK 1.x tries both of Polar's
    // signing keys: Standard Webhooks (secrets generated on or after
    // 8 September 2026) and Polar's original scheme (older secrets).
    event = await webhooks.validateEvent(body, headers, process.env.POLAR_WEBHOOK_SECRET ?? '');
  } catch (err) {
    if (err instanceof webhooks.PolarWebhookVerificationError) {
      // Signature check failed -> the request is not from Polar. Reject it.
      console.error('Webhook signature verification failed:', err.message);
      return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
    }
    // Signature was valid, but the payload isn't JSON or its event type is newer
    // than this SDK version. The event IS authentic, so acknowledge it with a
    // 2xx — an error would make Polar retry and eventually disable the endpoint.
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.warn('Received a valid webhook the SDK could not parse:', message);
    return NextResponse.json({ received: true, parsed: false }, { status: 202 });
  }

  // Handle the event based on its type. `event.data` is the resource itself
  // (an Order, Subscription, Customer, etc.).
  switch (event.type) {
    case 'checkout.updated':
      console.log('Checkout updated:', event.data.id);
      // Your code: track conversion, react to a confirmed checkout
      break;

    case 'order.created':
      console.log('Order created:', event.data.id);
      // Your code: record the order (check event.data.billing_reason)
      break;

    case 'order.paid':
      console.log('Order paid:', event.data.id);
      // Your code: fulfill the purchase, grant access, send a receipt
      break;

    case 'order.refunded':
      console.log('Order refunded:', event.data.id);
      // Your code: reverse fulfillment, update accounting
      break;

    case 'subscription.created':
      console.log('Subscription created:', event.data.id);
      // Your code: provision access, send a welcome email
      break;

    case 'subscription.canceled':
      console.log('Subscription canceled (cancels at period end):', event.data.id);
      // Your code: schedule retention, mark pending cancellation
      break;

    case 'subscription.revoked':
      console.log('Subscription revoked:', event.data.id);
      // Your code: revoke access to paid features
      break;

    case 'customer.state_changed':
      console.log('Customer state changed:', event.data.id);
      // Your code: sync entitlements from the customer state
      break;

    default:
      console.log(`Unhandled event type: ${event.type}`);
  }

  // Respond fast (Polar times out at 10s) to acknowledge receipt.
  return NextResponse.json({ received: true });
}
