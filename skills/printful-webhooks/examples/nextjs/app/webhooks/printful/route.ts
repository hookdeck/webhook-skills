// Generated with: printful-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { isHexSecret, verifyPrintfulSignature } from '../../../lib/printful';

export async function POST(request: NextRequest) {
  const secret = process.env.PRINTFUL_WEBHOOK_SECRET;
  if (!isHexSecret(secret)) {
    console.error('PRINTFUL_WEBHOOK_SECRET is not set or is not a hex string');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get('x-pf-webhook-signature');

  // Verify the signature before trusting the payload
  if (!verifyPrintfulSignature(rawBody, signature, secret)) {
    console.error('Printful webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  // Parse only after verification
  let event: any;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const { type, store_id, retries, data } = event;
  // Identifies which webhook configuration sent the event (not secret, not signed)
  const publicKey = request.headers.get('x-pf-webhook-public-key');
  console.log(`Received ${type} for store ${store_id} (retries ${retries}, config ${publicKey})`);

  switch (type) {
    case 'order_created':
      console.log(`Order ${data?.order?.id} created (status ${data?.order?.status})`);
      break;

    case 'order_updated':
      console.log(`Order ${data?.order?.id} updated (status ${data?.order?.status})`);
      break;

    case 'order_failed':
      console.log(`Order ${data?.order?.id} failed: ${data?.reason}`);
      break;

    case 'shipment_sent':
      console.log(`Shipment ${data?.shipment?.id} for order ${data?.order?.id} sent, tracking ${data?.shipment?.tracking_number}`);
      break;

    case 'catalog_stock_updated':
      // data is an array of { catalog_product_id, catalog_variant_id, techniques, availability }
      for (const change of Array.isArray(data) ? data : []) {
        console.log(`Variant ${change.catalog_variant_id} of product ${change.catalog_product_id}: ${change.availability}`);
      }
      break;

    default:
      // order_canceled, shipment_delivered, shipment_returned, ... and anything new
      console.log(`Unhandled event type: ${type}`);
  }

  return NextResponse.json({ received: true });
}
