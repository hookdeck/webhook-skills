// Generated with: zerohash-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// zerohash's docs suggest a window of ±5 minutes.
const TOLERANCE_MS = 5 * 60 * 1000;

function timingSafeEqual(a: string, b: string): boolean {
  try {
    return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  } catch {
    return false; // length mismatch => invalid
  }
}

/**
 * Verify a zerohash webhook.
 *
 * zerohash sets one security method per platform. Both sign the RAW body with
 * the x-zh-hook-timestamp value (UNIX milliseconds) appended, no delimiter:
 *  - RSA (the default): x-zh-hook-rsa-signature = hex RSA-PSS (SHA-256,
 *    MGF1-SHA256), checked with ZEROHASH_RSA_PUBLIC_KEY (the PEM zh-public-key).
 *  - Shared Secret: x-zh-hook-signature = hex HMAC-SHA256, checked with
 *    ZEROHASH_WEBHOOK_SECRET.
 * The legacy -256 headers sign the payload alone and will be phased out.
 */
function verifyZeroHash(rawBody: Buffer, headers: Headers): boolean {
  const timestamp = headers.get('x-zh-hook-timestamp');
  if (!timestamp || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(Date.now() - Number(timestamp)) > TOLERANCE_MS) return false;

  const signedMessage = Buffer.concat([rawBody, Buffer.from(timestamp, 'utf8')]);
  const rsaPublicKey = process.env.ZEROHASH_RSA_PUBLIC_KEY;
  const webhookSecret = process.env.ZEROHASH_WEBHOOK_SECRET;

  const rsaSignature = headers.get('x-zh-hook-rsa-signature');
  if (rsaSignature && rsaPublicKey) {
    try {
      return crypto.verify(
        'sha256',
        signedMessage,
        {
          key: rsaPublicKey,
          padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
          saltLength: crypto.constants.RSA_PSS_SALTLEN_AUTO,
        },
        Buffer.from(rsaSignature, 'hex')
      );
    } catch {
      return false;
    }
  }

  const hmacSignature = headers.get('x-zh-hook-signature');
  if (hmacSignature && webhookSecret) {
    const expected = crypto
      .createHmac('sha256', webhookSecret)
      .update(signedMessage)
      .digest('hex');
    return timingSafeEqual(expected, hmacSignature);
  }

  return false;
}

export async function POST(request: NextRequest) {
  // Read the RAW body for signature verification (do not JSON.parse first).
  const rawBody = Buffer.from(await request.arrayBuffer());

  if (
    !request.headers.get('x-zh-hook-rsa-signature') &&
    !request.headers.get('x-zh-hook-signature')
  ) {
    return NextResponse.json(
      { error: 'Missing zerohash signature header' },
      { status: 400 }
    );
  }

  if (!verifyZeroHash(rawBody, request.headers)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  // The payload type travels in a header; bodies don't carry it.
  const payloadType = request.headers.get('x-zh-hook-payload-type');
  // zerohash provides this ID for idempotency checks.
  const notificationId = request.headers.get('x-zh-hook-notification-id');
  const data = JSON.parse(rawBody.toString('utf8'));

  // Your code: skip notificationId if you've already processed it.
  switch (payloadType) {
    case 'trade.status_changed':
      console.log(`Trade ${data.trade_id} state: ${data.trade_state}`);
      // Your code: accepted, active or terminated (settled).
      break;

    case 'payment_status_changed':
      // ACH and RTP bodies use transaction_id and payment_status;
      // blockchain payment bodies use payment_id and status.
      console.log(
        `Payment ${data.transaction_id ?? data.payment_id} status: ${
          data.payment_status ?? data.status
        }`
      );
      // Your code: update the payment's state.
      break;

    case 'participant_status_changed':
      console.log(`Participant ${data.participant_code}: ${data.participant_status}`);
      // Your code: enable or restrict the customer.
      break;

    case 'account_balance.changed':
      console.log(`Balance: ${data.asset} ${data.account_type} = ${data.balance}`);
      // Your code: reconcile the account balance.
      break;

    default:
      console.log(`Unhandled payload type: ${payloadType} (${notificationId})`);
  }

  // Return 200 to acknowledge receipt.
  return NextResponse.json({ received: true });
}
