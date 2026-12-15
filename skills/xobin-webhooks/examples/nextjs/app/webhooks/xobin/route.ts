// Generated with: xobin-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// x-xobin-signature is the 43-character unpadded base64url of a 32-byte digest
const SIG_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Verify a Xobin webhook signature.
 *
 * x-xobin-signature = base64url(HMAC-SHA256(secret, raw body)), no padding.
 * The secret is the custom webhook secret, or the company API key if none
 * was set, used as UTF-8 bytes.
 */
export function verifyXobinSignature(
  rawBody: Buffer,
  signature: string | null,
  secret: string | undefined
): boolean {
  if (!signature || !secret || !SIG_RE.test(signature)) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('base64url'); // URL-safe alphabet, no '=' padding

  const received = Buffer.from(signature, 'latin1');
  const computed = Buffer.from(expected, 'latin1');
  if (received.length !== computed.length) {
    return false;
  }
  return crypto.timingSafeEqual(received, computed);
}

export async function POST(request: NextRequest) {
  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get('x-xobin-signature');

  // Verify the signature before trusting the payload
  if (!verifyXobinSignature(rawBody, signature, process.env.XOBIN_WEBHOOK_SECRET)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  // Parse only after verification
  let payload: any;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  // The event name is in the body's `event` field and the x-xobin-event header
  const eventType: string | null = payload.event || request.headers.get('x-xobin-event');
  const companyId = request.headers.get('x-company-id');

  switch (eventType) {
    case 'tracks.applicant.completed': {
      const { event_id, track, stage, applicant, source } = payload;
      console.log(
        `Applicant ${applicant?.application_id} completed track ${track?.id} ` +
        `(stage ${stage?.name}, source ${source}, event ${event_id}, company ${companyId})`
      );
      // e.g. create the candidate in your ATS, using event_id for idempotency
      break;
    }

    case 'assessments.create':
    case 'assessments.updates':
      console.log(`${eventType}: assessment ${payload.data?.assessment_id} (${payload.data?.status})`);
      break;

    default:
      // Other events, and workflow payloads without an `event` field
      console.log(`Unhandled Xobin event: ${eventType ?? 'unknown'}`);
  }

  return NextResponse.json({ received: true });
}
