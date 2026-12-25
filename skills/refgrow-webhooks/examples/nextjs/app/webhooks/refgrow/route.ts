// Generated with: refgrow-webhooks skill
// https://github.com/hookdeck/webhook-skills

import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// Refgrow signs the raw request body:
//   X-Refgrow-Signature: "sha256=" + lowercase hex HMAC-SHA256 of the raw body
// The key is the webhook's secret, used as a plain string.
// https://refgrow.com/docs/webhooks
function verifyRefgrow(rawBody: Buffer, signatureHeader: string | null, secret: string): boolean {
  if (!secret || !signatureHeader) return false;
  // Check the format before decoding (Buffer.from(..., 'hex') drops bad characters)
  const match = /^sha256=([0-9a-fA-F]{64})$/.exec(signatureHeader);
  if (!match) return false;

  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const received = Buffer.from(match[1], 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

export async function POST(request: NextRequest) {
  const secret = process.env.REFGROW_WEBHOOK_SECRET;
  if (!secret) {
    console.error('REFGROW_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Raw bytes: read before any JSON parsing
  const rawBody = Buffer.from(await request.arrayBuffer());
  if (!verifyRefgrow(rawBody, request.headers.get('x-refgrow-signature'), secret)) {
    console.error('Refgrow webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (payload === null || typeof payload !== 'object') {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const { affiliate = {}, conversion = {}, payout = {}, referral = {}, referrer = {} } = payload;

  switch (payload.event) {
    case 'conversion.created':
    case 'conversion.updated':
      console.log(`Conversion ${conversion.id} (${payload.event}): ${conversion.amount}, commission ${conversion.commission_amount} for partner ${referrer.id}`);
      break;
    case 'affiliate.created':
    case 'affiliate.updated':
      console.log(`Partner ${affiliate.id} (${payload.event}): ${affiliate.email ?? affiliate.user_email}`);
      break;
    case 'referral.created':
      console.log(`Referral ${referral.id} for partner ${referral.affiliate_id}`);
      break;
    case 'payout.created':
      console.log(`Payout ${payout.id}: ${payout.amount} to partner ${affiliate.id}`);
      break;
    case 'test':
      console.log('Test event received');
      break;
    default:
      console.log(`Unhandled event: ${payload.event}`);
  }

  return NextResponse.json({ received: true });
}
