// Generated with: smartcar-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import smartcar from 'smartcar';

// SC-Signature is the hex HMAC-SHA256 of the raw body, keyed with the AMT.
// Hash the bytes as received: the SDK's verifyPayload re-serializes a parsed
// object, which only matches if JSON.stringify reproduces the body exactly.
function verifySignature(rawBody: string, signature: string | null, amt: string): boolean {
  if (!signature) return false;
  const expected = crypto.createHmac('sha256', amt).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  // Application Management Token (AMT) — keys the HMAC for both the VERIFY
  // challenge and per-payload SC-Signature verification.
  const AMT = process.env.SMARTCAR_MANAGEMENT_TOKEN as string;

  // Read the raw body first: the signature covers the exact bytes Smartcar sent.
  const rawBody = await request.text();

  // 1. Verify the SC-Signature header first. VERIFY requests are signed too,
  //    and Smartcar's docs say never to hash a challenge from an unverified
  //    request.
  if (!verifySignature(rawBody, request.headers.get('sc-signature'), AMT)) {
    console.error('Smartcar signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let event: any;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // 2. VERIFY handshake — return the challenge hashed with the AMT within 15s
  //    so the webhook is activated.
  if (event.eventType === 'VERIFY') {
    const hmac = smartcar.hashChallenge(AMT, event.data.challenge);
    return NextResponse.json({ challenge: hmac }, { status: 200 });
  }

  // 3. Handle the event. Dedupe on event.eventId (stable across retries).
  switch (event.eventType) {
    case 'VEHICLE_STATE': {
      const triggers = (event.data.triggers || []).map((t: any) => t.code).join(', ');
      console.log(`VEHICLE_STATE for ${event.data.vehicle.id} — triggered by: ${triggers}`);
      // Your code: persist event.data.signals (order events with
      // event.meta.sequence), update dashboards, fire alerts.
      break;
    }

    case 'VEHICLE_ERROR': {
      for (const err of event.data.errors || []) {
        console.log(`VEHICLE_ERROR for ${event.data.vehicle.id}: ${err.code} (${err.state})`);
      }
      // Your code: surface connection issues, and clear them on a follow-up
      // event with errors[].state === 'RESOLVED'.
      break;
    }

    default:
      console.log(`Unhandled event type: ${event.eventType}`);
  }

  // Acknowledge quickly (respond within 15s). Do heavy work asynchronously.
  return NextResponse.json({ received: true }, { status: 200 });
}
